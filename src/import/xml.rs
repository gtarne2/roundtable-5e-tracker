//! Reading the XML the older character apps write.

use roxmltree::{Document, Node};

use super::text::{entities, squeeze};

/// XML only knows five named characters. Text pasted from a web page brings others, such as
/// `&nbsp;`, which would make the whole file unreadable.
pub(super) fn repair(xml: String) -> String {
    const OWN: [&str; 5] = ["amp;", "lt;", "gt;", "quot;", "apos;"];
    if !xml
        .match_indices('&')
        .any(|(at, _)| !stands(&xml[at + 1..], &OWN))
    {
        return xml;
    }
    let mut output = String::with_capacity(xml.len());
    let mut rest = xml.as_str();
    while let Some((head, tail)) = rest.split_once('&') {
        output.push_str(head);
        rest = tail;
        if stands(tail, &OWN) {
            output.push('&');
            continue;
        }
        let end = tail.bytes().take(10).position(|byte| byte == b';');
        let known = end.map(|end| entities(&format!("&{}", &tail[..=end])));
        match (known, end) {
            (Some(text), Some(end)) if !text.starts_with('&') => {
                output.push_str(&text);
                rest = &tail[end + 1..];
            }
            _ => output.push_str("&amp;"),
        }
    }
    output.push_str(rest);
    output
}

/// True when the text after `&` is a reference every XML reader understands.
fn stands(tail: &str, own: &[&str]) -> bool {
    tail.starts_with('#') || own.iter().any(|name| tail.starts_with(name))
}

/// Reads the file. Its text is already decoded, whatever encoding it declares.
pub(super) fn document(xml: &str) -> Result<Document<'_>, String> {
    Document::parse(xml).map_err(|error| format!("this XML could not be read ({error})"))
}

pub(super) fn child<'a, 'doc>(node: Node<'a, 'doc>, tag: &str) -> Option<Node<'a, 'doc>> {
    node.children().find(|child| child.has_tag_name(tag))
}

pub(super) fn children<'a, 'doc: 'a>(
    node: Node<'a, 'doc>,
    tag: &'static str,
) -> impl Iterator<Item = Node<'a, 'doc>> {
    node.children().filter(move |child| child.has_tag_name(tag))
}

/// The text inside a child with its line breaks, when there is any.
pub(super) fn text<'a>(node: Node<'a, '_>, tag: &str) -> Option<&'a str> {
    child(node, tag)?
        .text()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// The text inside a child as one line.
pub(super) fn line(node: Node<'_, '_>, tag: &str) -> Option<String> {
    text(node, tag).map(squeeze)
}

/// Apps store a whole number as "5" or "5.0".
pub(super) fn number(node: Node<'_, '_>, tag: &str) -> Option<i32> {
    whole(text(node, tag)?)
}

pub(super) fn whole(text: &str) -> Option<i32> {
    let value: f64 = text.trim().parse().ok()?;
    (value.abs() < 1_000_000.0).then(|| value.floor() as i32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn characters_xml_does_not_know_are_replaced() {
        let fixed = |text: &str| repair(text.to_owned());
        assert_eq!(
            fixed("a&nbsp;b &amp; c &#39;d&#39;"),
            "a b &amp; c &#39;d&#39;"
        );
        assert_eq!(
            fixed("Salt & Pepper &made; up"),
            "Salt &amp; Pepper &amp;made; up"
        );
        assert_eq!(fixed("<p>&lt;</p>"), "<p>&lt;</p>");
    }
}
