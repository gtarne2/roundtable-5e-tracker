//! Turns the text other apps store (HTML fragments or plain paragraphs) into description nodes.

use crate::aurora::{ContentElement, ContentNode};

pub(super) fn element(tag: &str, children: Vec<ContentNode>) -> ContentNode {
    ContentNode::Element(plain_element(tag, children))
}

pub(super) fn plain_element(tag: &str, children: Vec<ContentNode>) -> ContentElement {
    ContentElement {
        tag: tag.to_owned(),
        attributes: Default::default(),
        children,
    }
}

pub(super) fn paragraph(text: &str) -> ContentNode {
    element("p", vec![ContentNode::Text(text.to_owned())])
}

/// One paragraph for each non-empty line.
pub(super) fn paragraphs(text: &str) -> Vec<ContentNode> {
    text.lines()
        .map(squeeze)
        .filter(|line| !line.is_empty())
        .map(|line| paragraph(&line))
        .collect()
}

/// Collapses runs of white space, including non-breaking spaces, and trims the ends.
pub(super) fn squeeze(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The readable text of a list of nodes, with blocks separated by a space.
pub(super) fn plain(nodes: &[ContentNode]) -> String {
    fn write(nodes: &[ContentNode], output: &mut String) {
        for node in nodes {
            match node {
                ContentNode::Text(text) => output.push_str(text),
                ContentNode::Element(element) => {
                    write(&element.children, output);
                    if !INLINE.contains(&element.tag.as_str()) {
                        output.push(' ');
                    }
                }
            }
        }
    }
    let mut output = String::new();
    write(nodes, &mut output);
    squeeze(&output)
}

/// The first sentences of a description, for the one-line summary on the sheet.
pub(super) fn summary(nodes: &[ContentNode]) -> Option<String> {
    const LONGEST: usize = 220;
    let text = plain(nodes);
    // The credit line under a text from the free rules isn't part of what it does.
    let text = text.split(" Text from the SRD ").next().unwrap_or_default();
    let mut end = 0;
    for (at, _) in text.match_indices(['.', '!', '?']) {
        // "1.5", "10 ft." and "Int." do not end a sentence.
        let word = text[..at].rsplit(' ').next().unwrap_or_default();
        if text[at + 1..].chars().next().is_some_and(|ch| ch != ' ')
            || ["ft", "lb", "vs", "Str", "Dex", "Con", "Int", "Wis", "Cha"].contains(&word)
        {
            continue;
        }
        if at + 1 > LONGEST && end > 0 {
            break;
        }
        end = at + 1;
        if end > 60 {
            break;
        }
    }
    let sentence = if end == 0 {
        text
    } else {
        &text[..end]
    };
    if sentence.is_empty() {
        return None;
    }
    if sentence.chars().count() <= LONGEST {
        return Some(sentence.to_owned());
    }
    let cut: String = sentence.chars().take(LONGEST).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
    Some(format!("{cut}…"))
}

const INLINE: [&str; 9] = ["span", "em", "i", "b", "strong", "sub", "sup", "a", "u"];
const VOID: [&str; 4] = ["br", "hr", "img", "input"];

/// Reads an HTML fragment without trusting it: attributes are dropped, scripts and styles are
/// skipped, headings become bold paragraphs, and unbalanced tags are closed.
pub(super) fn html(source: &str) -> Vec<ContentNode> {
    let mut stack: Vec<(String, Vec<ContentNode>)> = vec![(String::new(), Vec::new())];
    let mut rest = source;
    while let Some(start) = rest.find('<') {
        push_text(&mut stack, &rest[..start]);
        let tail = &rest[start + 1..];
        if let Some(comment) = tail.strip_prefix("!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        let named = tail
            .chars()
            .next()
            .is_some_and(|ch| ch.is_ascii_alphabetic() || ch == '/');
        let Some(end) = tag_end(tail).filter(|_| named) else {
            push_text(&mut stack, "<");
            rest = tail;
            continue;
        };
        let tag = &tail[..end];
        rest = &tail[end + 1..];
        let closing = tag.starts_with('/');
        let name: String = tag
            .trim_start_matches('/')
            .chars()
            .take_while(char::is_ascii_alphanumeric)
            .collect::<String>()
            .to_ascii_lowercase();
        if closing {
            if let Some(depth) = stack.iter().rposition(|(open, _)| *open == name)
                && depth > 0
            {
                while stack.len() > depth {
                    close(&mut stack);
                }
            }
        } else if matches!(name.as_str(), "script" | "style") {
            let end = rest.to_ascii_lowercase().find(&format!("</{name}"));
            rest = end.map_or("", |end| &rest[end..]);
        } else if VOID.contains(&name.as_str()) {
            if matches!(name.as_str(), "br" | "hr") {
                push(&mut stack, element(&name, Vec::new()));
            }
        } else if !tag.ends_with('/') && stack.len() < 60 {
            // HTML lets a list item or paragraph end where the next one starts.
            if matches!(name.as_str(), "li" | "p")
                && stack.last().is_some_and(|(open, _)| *open == name)
            {
                close(&mut stack);
            }
            stack.push((name, Vec::new()));
        }
    }
    push_text(&mut stack, rest);
    while stack.len() > 1 {
        close(&mut stack);
    }
    stack.pop().map(|(_, nodes)| nodes).unwrap_or_default()
}

/// The end of a tag, ignoring any `>` inside a quoted attribute.
fn tag_end(tail: &str) -> Option<usize> {
    let mut quote = None;
    for (at, ch) in tail.char_indices() {
        match (quote, ch) {
            (Some(open), _) if open == ch => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(ch),
            (None, '>') => return Some(at),
            _ => {}
        }
    }
    tail.find('>')
}

fn push(stack: &mut [(String, Vec<ContentNode>)], node: ContentNode) {
    if let Some((_, nodes)) = stack.last_mut() {
        nodes.push(node);
    }
}

fn push_text(stack: &mut [(String, Vec<ContentNode>)], raw: &str) {
    if raw.is_empty() {
        return;
    }
    let text = entities(raw);
    if text.trim().is_empty() {
        // Line breaks between blocks are layout only; a single space inside a line matters.
        if raw.contains('\n') || stack.last().is_none_or(|(_, nodes)| nodes.is_empty()) {
            return;
        }
        push(stack, ContentNode::Text(" ".into()));
        return;
    }
    push(
        stack,
        ContentNode::Text(text.replace(['\n', '\r', '\t'], " ")),
    );
}

fn close(stack: &mut Vec<(String, Vec<ContentNode>)>) {
    let Some((tag, children)) = stack.pop() else {
        return;
    };
    let node = match tag.as_str() {
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => element("p", vec![element("strong", children)]),
        _ => element(&tag, children),
    };
    push(stack, node);
}

pub(super) fn entities(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        output.push_str(&rest[..start]);
        let tail = &rest[start + 1..];
        let known = tail
            .char_indices()
            .take(10)
            .find(|(_, ch)| *ch == ';')
            .and_then(|(end, _)| Some((end, entity(&tail[..end])?)));
        match known {
            Some((end, value)) => {
                output.push_str(&value);
                rest = &tail[end + 1..];
            }
            None => {
                output.push('&');
                rest = tail;
            }
        }
    }
    output.push_str(rest);
    output
}

fn entity(name: &str) -> Option<String> {
    let known = match name {
        "amp" => "&",
        "lt" => "<",
        "gt" => ">",
        "quot" => "\"",
        "apos" => "'",
        "nbsp" => " ",
        "rsquo" => "’",
        "lsquo" => "‘",
        "rdquo" => "”",
        "ldquo" => "“",
        "ndash" => "–",
        "mdash" => "—",
        "hellip" => "…",
        "times" => "×",
        "bull" => "•",
        "frac12" => "½",
        _ => {
            let code = name.strip_prefix('#')?;
            let value = match code.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => code.parse().ok()?,
            };
            return char::from_u32(value).map(String::from);
        }
    };
    Some(known.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untrusted_html_becomes_balanced_plain_nodes() {
        let nodes = html(
            "<p class=\"a>b\">Deals <strong>2d6</strong> fire &amp; smoke</p>\n<script>alert('<b>')</script><h2>More</h2><ul><li>One<li>Two</ul><p>5 < 6",
        );
        assert_eq!(plain(&nodes), "Deals 2d6 fire & smoke More One Two 5 < 6");
        assert!(!format!("{nodes:?}").contains("alert"));
        assert!(!format!("{nodes:?}").contains("class"));
    }

    #[test]
    fn a_summary_stops_at_a_sentence() {
        let text = "Short start. You gain a +1.5 bonus to something that takes a while to explain here. Never shown.";
        assert_eq!(
            summary(&paragraphs(text)).unwrap(),
            "Short start. You gain a +1.5 bonus to something that takes a while to explain here."
        );
        assert_eq!(
            summary(&paragraphs(
                "Teleport up to 60 ft. to a space you can see. Then rest."
            ))
            .unwrap(),
            "Teleport up to 60 ft. to a space you can see. Then rest."
        );
        assert_eq!(summary(&[]), None);
    }
}
