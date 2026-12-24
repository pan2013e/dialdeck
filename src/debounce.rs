use std::time::{Duration, Instant};

/// Trigger on the leading edge. Release and bounce events never start a timer.
#[derive(Default)]
pub struct Debounce {
    held: [bool; 6],
    last: [Option<Instant>; 6],
}

impl Debounce {
    pub fn accept(&mut self, i: usize, down: bool, at: Instant) -> bool {
        if !down {
            self.held[i] = false;
            return false;
        }
        let rotating = matches!(i, 3 | 5);
        if std::mem::replace(&mut self.held[i], true) && !rotating {
            return false;
        }
        // Detents are pulses and some firmwares coalesce their key-up reports.
        let interval = Duration::from_millis(if rotating { 5 } else { 24 });
        if self.last[i].is_some_and(|last| at.saturating_duration_since(last) < interval) {
            return false;
        }
        self.last[i] = Some(at);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_edge_is_immediate_and_buttons_are_independent() {
        let mut gate = Debounce::default();
        let t = Instant::now();
        for i in [0, 1, 2, 4] {
            assert!(gate.accept(i, true, t));
            assert!(!gate.accept(i, false, t + Duration::from_millis(1)));
            assert!(!gate.accept(i, true, t + Duration::from_millis(9)));
            assert!(!gate.accept(i, false, t + Duration::from_millis(12)));
            assert!(gate.accept(i, true, t + Duration::from_millis(26)));
            assert!(!gate.accept(i, true, t + Duration::from_secs(1)));
        }
    }

    #[test]
    fn fast_detents_and_reversals_do_not_block_each_other() {
        let mut gate = Debounce::default();
        let t = Instant::now();
        assert!(gate.accept(3, true, t));
        assert!(!gate.accept(3, true, t + Duration::from_millis(2)));
        assert!(gate.accept(5, true, t + Duration::from_millis(3)));
        for n in 1..=100 {
            assert!(gate.accept(3, true, t + Duration::from_millis(6 * n)));
        }
    }
}
