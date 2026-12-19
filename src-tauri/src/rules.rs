//! Ausschlussregeln für die Zwischenablage.
//!
//! Unter Wayland kann ein Programm nicht erfragen, welches Fenster den Fokus hat.
//! Deshalb gibt es nur zwei Mechanismen:
//!
//! 1. **Passwortmanager-Hinweis** per MIME-Typ. Dieser Schutz ist fest eingebaut
//!    und kann in den Einstellungen nicht abgeschaltet werden. Solche Inhalte
//!    werden nicht einmal gelesen.
//! 2. **Benutzerdefinierte Text-Muster** (Regex). Ein Treffer verhindert die Speicherung.
//!
//! Regeln nach Fensternamen sind absichtlich nicht enthalten (folgt später).

use std::collections::HashSet;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// MIME-Typen, mit denen Passwortmanager (KeePassXC, KDE Wallet, Bitwarden …)
/// Inhalte als geheim markieren. Je nach Version wird eine der beiden Schreibweisen verwendet.
pub const PASSWORD_HINT_MIMES: [&str; 2] = [
    "x-kde-passwordManagerHint",
    "application/x-kde-passwordManagerHint",
];

/// Prüft, ob die angebotenen MIME-Typen einen Passwortmanager-Hinweis enthalten.
pub fn password_hint_present(mimes: &HashSet<String>) -> bool {
    PASSWORD_HINT_MIMES.iter().any(|hint| mimes.contains(*hint))
}

/// Eine benutzerdefinierte Ausschlussregel, wie sie in den Einstellungen gespeichert wird.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// Regulärer Ausdruck. Trifft er auf den Text zu, wird der Eintrag nicht gespeichert.
    pub pattern: String,
}

/// Grund, warum ein Clip nicht im Verlauf landet. Enthält bewusst keinen Inhalt.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SkipReason {
    PasswordManagerHint,
    TextRule { rule_id: String, rule_name: String },
    TooLarge,
    Empty,
}

struct CompiledRule {
    id: String,
    name: String,
    enabled: bool,
    regex: Regex,
}

/// Vorkompilierte Regeln. Wird bei jeder Einstellungsänderung neu erstellt.
pub struct RuleSet {
    rules: Vec<CompiledRule>,
}

impl RuleSet {
    /// Kompiliert alle Regeln. Ungültige Muster führen zu einer klaren Fehlermeldung
    /// mit dem Namen der betroffenen Regel.
    pub fn compile(rules: &[Rule]) -> Result<Self, String> {
        let mut compiled = Vec::with_capacity(rules.len());
        for rule in rules {
            let regex = Regex::new(&rule.pattern)
                .map_err(|e| format!("Regel \"{}\": ungültiges Muster ({e})", rule.name))?;
            compiled.push(CompiledRule {
                id: rule.id.clone(),
                name: rule.name.clone(),
                enabled: rule.enabled,
                regex,
            });
        }
        Ok(Self { rules: compiled })
    }

    /// Gibt den ersten aktiven Regel-Treffer zurück.
    pub fn first_match(&self, text: &str) -> Option<SkipReason> {
        self.rules
            .iter()
            .find(|rule| rule.enabled && rule.regex.is_match(text))
            .map(|rule| SkipReason::TextRule {
                rule_id: rule.id.clone(),
                rule_name: rule.name.clone(),
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(id: &str, pattern: &str, enabled: bool) -> Rule {
        Rule {
            id: id.into(),
            name: format!("rule-{id}"),
            enabled,
            pattern: pattern.into(),
        }
    }

    #[test]
    fn detects_password_hint_in_either_spelling() {
        let mut mimes = HashSet::new();
        mimes.insert("text/plain".to_string());
        assert!(!password_hint_present(&mimes));

        mimes.insert("x-kde-passwordManagerHint".to_string());
        assert!(password_hint_present(&mimes));

        let mut other = HashSet::new();
        other.insert("application/x-kde-passwordManagerHint".to_string());
        assert!(password_hint_present(&other));
    }

    #[test]
    fn text_rule_skips_matching_text() {
        let set = RuleSet::compile(&[rule("r1", r"^[A-Za-z0-9]{12,}$", true)]).unwrap();
        assert_eq!(
            set.first_match("abcdefghijklmnop"),
            Some(SkipReason::TextRule {
                rule_id: "r1".into(),
                rule_name: "rule-r1".into()
            })
        );
        assert_eq!(set.first_match("hello world"), None);
    }

    #[test]
    fn disabled_rule_is_ignored() {
        let set = RuleSet::compile(&[rule("r1", "secret", false)]).unwrap();
        assert_eq!(set.first_match("my secret"), None);
    }

    #[test]
    fn skip_reason_serializes_with_camel_case_fields() {
        let reason = SkipReason::TextRule {
            rule_id: "r1".into(),
            rule_name: "Token".into(),
        };
        let json = serde_json::to_value(&reason).unwrap();
        assert_eq!(json["kind"], "textRule");
        assert_eq!(json["ruleId"], "r1");
        assert_eq!(json["ruleName"], "Token");
        assert_eq!(serde_json::to_value(SkipReason::PasswordManagerHint).unwrap()["kind"], "passwordManagerHint");
    }

    #[test]
    fn invalid_pattern_reports_rule_name() {
        let err = RuleSet::compile(&[rule("bad", "([unclosed", true)]).err().unwrap();
        assert!(err.contains("rule-bad"), "error was: {err}");
    }
}
