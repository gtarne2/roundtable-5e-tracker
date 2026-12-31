//! The small arithmetic Foundry VTT stores in place of a number, such as
//! "max(1, @abilities.cha.mod)" or "5 * @classes.paladin.levels".

/// Works `text` out, asking `value` for each `@path`. Dice and unknown paths give `None`.
pub(super) fn evaluate(text: &str, value: &dyn Fn(&str) -> Option<f64>) -> Option<f64> {
    let mut parser = Parser {
        rest: text.trim(),
        value,
        depth: 0,
    };
    let result = parser.sum()?;
    parser.space();
    (parser.rest.is_empty() && result.is_finite()).then_some(result)
}

struct Parser<'a> {
    rest: &'a str,
    value: &'a dyn Fn(&str) -> Option<f64>,
    depth: u32,
}

impl<'a> Parser<'a> {
    fn space(&mut self) {
        self.rest = self.rest.trim_start();
    }

    fn take(&mut self, symbol: char) -> bool {
        self.space();
        match self.rest.strip_prefix(symbol) {
            Some(rest) => {
                self.rest = rest;
                true
            }
            None => false,
        }
    }

    fn sum(&mut self) -> Option<f64> {
        let mut total = self.product()?;
        loop {
            if self.take('+') {
                total += self.product()?;
            } else if self.take('-') {
                total -= self.product()?;
            } else {
                return Some(total);
            }
        }
    }

    fn product(&mut self) -> Option<f64> {
        let mut total = self.atom()?;
        loop {
            if self.take('*') {
                total *= self.atom()?;
            } else if self.take('/') {
                let divisor = self.atom()?;
                if divisor == 0.0 {
                    return None;
                }
                total /= divisor;
            } else {
                return Some(total);
            }
        }
    }

    fn atom(&mut self) -> Option<f64> {
        self.depth += 1;
        if self.depth > 200 {
            return None;
        }
        if self.take('-') {
            return Some(-self.atom()?);
        }
        if self.take('+') {
            return self.atom();
        }
        if self.take('(') {
            let result = self.sum()?;
            return self.take(')').then_some(result);
        }
        if self.take('@') {
            let path = self.word(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'));
            return (self.value)(path);
        }
        if self.rest.starts_with(|ch: char| ch.is_ascii_digit()) {
            return self
                .word(|ch| ch.is_ascii_digit() || ch == '.')
                .parse()
                .ok();
        }
        let name = self
            .word(|ch| ch.is_ascii_alphabetic())
            .to_ascii_lowercase();
        if name.is_empty() || !self.take('(') {
            return None;
        }
        let mut values = vec![self.sum()?];
        while self.take(',') {
            values.push(self.sum()?);
        }
        if !self.take(')') {
            return None;
        }
        Some(match name.as_str() {
            "floor" => values[0].floor(),
            "ceil" => values[0].ceil(),
            "round" => values[0].round(),
            "abs" => values[0].abs(),
            "min" => values.into_iter().fold(f64::INFINITY, f64::min),
            "max" => values.into_iter().fold(f64::NEG_INFINITY, f64::max),
            _ => return None,
        })
    }

    fn word(&mut self, belongs: impl Fn(char) -> bool) -> &'a str {
        let end = self.rest.find(|ch| !belongs(ch)).unwrap_or(self.rest.len());
        let (word, rest) = self.rest.split_at(end);
        self.rest = rest;
        word
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arithmetic_follows_the_usual_order() {
        let value = |path: &str| match path {
            "prof" => Some(3.0),
            "abilities.cha.mod" => Some(-1.0),
            "classes.paladin.levels" => Some(4.0),
            _ => None,
        };
        for (text, expected) in [
            ("2 + 3 * 4", Some(14.0)),
            ("max(1, @abilities.cha.mod)", Some(1.0)),
            ("@classes.paladin.levels * 5", Some(20.0)),
            ("ceil(@prof / 2) + -1", Some(1.0)),
            ("(2 + 1) * (1 + 1)", Some(6.0)),
            ("@unknown + 1", None),
            ("1d6 + 2", None),
            ("1 / 0", None),
            ("", None),
            ("min(", None),
        ] {
            assert_eq!(evaluate(text, &value), expected, "{text}");
        }
    }
}
