use std::path::PathBuf;

/// Play order + gapless bookkeeping: `loaded` = items from `pos` already in audio sink.
#[derive(Debug, Default)]
pub struct Queue {
    items: Vec<PathBuf>,
    pos: usize,
    loaded: usize,
}

impl Queue {
    pub fn new(items: Vec<PathBuf>, start: usize) -> Self {
        Self { pos: start.min(items.len()), items, loaded: 0 }
    }

    /// None once queue ran out.
    pub fn current(&self) -> Option<&PathBuf> {
        self.items.get(self.pos)
    }

    /// Items in the audio sink, current first.
    pub fn loaded(&self) -> &[PathBuf] {
        &self.items[self.pos..self.pos + self.loaded]
    }

    /// Items after current, for queue display.
    pub fn upcoming(&self) -> &[PathBuf] {
        self.items.get(self.pos + 1..).unwrap_or(&[])
    }

    /// Item to append now: current on fresh start, next one as gapless preload.
    pub fn wanted(&self) -> Option<&PathBuf> {
        self.items.get(self.pos + self.loaded).filter(|_| self.loaded < 2)
    }

    /// The wanted item is in the sink.
    pub fn added(&mut self) {
        self.loaded += 1;
    }

    /// The wanted item can't be opened: out, what follows takes its place (what plays goes on).
    pub fn drop_wanted(&mut self) {
        if self.wanted().is_some() {
            self.items.remove(self.pos + self.loaded);
        }
    }

    /// Sink holds `left` sources now. Drop finished ones, return how many.
    pub fn sync(&mut self, left: usize) -> usize {
        let done = self.loaded.saturating_sub(left);
        self.pos += done;
        self.loaded -= done;
        done
    }

    /// Keep current only (play order changed elsewhere): items after it leave the sink.
    pub fn truncate(&mut self) {
        self.items.truncate(self.pos + 1);
        self.loaded = self.loaded.min(1);
    }

    /// Nothing past `more` items after what's loaded now: the run ends there (its server can't be reached).
    pub fn end_after(&mut self, more: usize) {
        self.items.truncate(self.pos + self.loaded + more);
    }

    /// Move by `delta`. False if out of range. Caller resets sink.
    pub fn jump(&mut self, delta: isize) -> bool {
        match self.pos.checked_add_signed(delta) {
            Some(p) if p < self.items.len() => {
                self.pos = p;
                self.loaded = 0;
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(n: usize, start: usize) -> Queue {
        Queue::new((0..n).map(|i| PathBuf::from(i.to_string())).collect(), start)
    }

    /// Loads all it wants, as a sink where every item opens.
    fn load(q: &mut Queue) -> Vec<String> {
        let mut out = Vec::new();
        while let Some(path) = q.wanted() {
            out.push(path.display().to_string());
            q.added();
        }
        out
    }

    fn names(v: Vec<PathBuf>) -> Vec<String> {
        v.into_iter().map(|p| p.display().to_string()).collect()
    }

    #[test]
    fn start_is_clamped() {
        assert_eq!(q(3, 1).current(), Some(&PathBuf::from("1")));
        assert_eq!(q(3, 9).current(), None);
        assert!(q(0, 0).wanted().is_none());
    }

    #[test]
    fn preloads_next_once() {
        let mut q = q(3, 0);
        assert_eq!(load(&mut q), ["0", "1"]);
        assert!(q.wanted().is_none());
    }

    #[test]
    fn gapless_chain_advances_and_preloads_following() {
        let mut q = q(3, 0);
        load(&mut q);
        assert_eq!(q.sync(2), 0);
        // Track 0 ended, sink now plays preloaded 1.
        assert_eq!(q.sync(1), 1);
        assert_eq!(q.current(), Some(&PathBuf::from("1")));
        assert_eq!(load(&mut q), ["2"]);
        assert_eq!(q.sync(1), 1);
        assert!(q.wanted().is_none(), "last track: nothing to preload");
        assert_eq!(q.sync(0), 1);
        assert_eq!(q.current(), None);
    }

    #[test]
    fn upcoming_follows_position() {
        let mut q = q(3, 0);
        assert_eq!(names(q.upcoming().to_vec()), ["1", "2"]);
        q.jump(2);
        assert!(q.upcoming().is_empty());
        load(&mut q);
        q.sync(0);
        assert!(q.upcoming().is_empty(), "past end: no panic");
    }

    #[test]
    fn failed_decode_is_skipped() {
        // Current fails to decode: the next one is current.
        let mut q = q(4, 0);
        q.drop_wanted();
        assert_eq!(q.current(), Some(&PathBuf::from("1")));
        q.added();
        // The next one fails while this one plays: it plays on, the one after is next.
        q.drop_wanted();
        assert_eq!(q.sync(1), 0);
        assert_eq!(q.current(), Some(&PathBuf::from("1")));
        assert_eq!(names(q.upcoming().to_vec()), ["3"]);
        assert_eq!(load(&mut q), ["3"]);
    }

    #[test]
    fn truncate_keeps_current_and_drops_preload() {
        let mut q = q(4, 0);
        load(&mut q);
        q.truncate();
        assert_eq!(names(q.loaded().to_vec()), ["0"], "preloaded next must leave sink");
        assert!(q.upcoming().is_empty());
        assert!(q.wanted().is_none());
        // Current ends: stopped preload drained too, sink empty.
        assert_eq!(q.sync(0), 1);
        assert_eq!(q.current(), None);
        // Nothing loaded yet (fresh start): nothing to drop.
        let mut fresh = super::Queue::new(vec![PathBuf::from("a"), PathBuf::from("b")], 0);
        fresh.truncate();
        assert_eq!(load(&mut fresh), ["a"]);
    }

    #[test]
    fn a_run_ended_where_it_is_loaded_goes_no_further() {
        let mut q = q(5, 1);
        q.added();
        q.end_after(1);
        assert_eq!(names(q.upcoming().to_vec()), ["2"]);
        q.end_after(0);
        assert!(q.upcoming().is_empty() && q.wanted().is_none());
        assert_eq!(q.sync(0), 1);
        assert_eq!(q.current(), None);
    }

    #[test]
    fn jump_bounds_and_reload() {
        let mut q = q(3, 0);
        load(&mut q);
        assert!(!q.jump(-1));
        assert!(q.jump(2));
        assert_eq!(load(&mut q), ["2"]);
        assert!(!q.jump(1));
        // After end, prev goes back to last track.
        q.sync(0);
        assert!(q.jump(-1));
        assert_eq!(q.current(), Some(&PathBuf::from("2")));
    }
}
