//! Entrances and exits that uncover a shape (split, circle, box, diamond, plus, wipe), drawn as a
//! soft-edged mask on the shape's kept picture. DeckCraft crops and fades instead, so its timeline
//! is given a wipe in their place: the wipe's crop carries their timing, and draws nothing itself.

use std::borrow::Cow;
use std::collections::HashMap;
use std::ops::Deref;

use deckcraft_anim::Timeline;
use deckcraft_model::anim::TextBuild;
use deckcraft_model::{AnimClass, Animation, ShapeId, ShapeKind, Slide};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Figure {
    /// Opens up and down from a level line.
    SplitHorizontal,
    /// Opens left and right from an upright line.
    SplitVertical,
    Circle,
    Box,
    Diamond,
    Plus,
    WipeFromLeft,
    WipeFromRight,
    WipeFromTop,
    WipeFromBottom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Cover {
    pub figure: Figure,
    /// Uncovers from the outside towards the middle.
    pub inward: bool,
}

impl Cover {
    /// How much of the point (`u`, `v`) in the shape's box (0..1 each) shows when `e` (0..1) of
    /// the shape is uncovered. Points outside the box (shadows) go with the nearest edge.
    ///
    /// The front moves evenly, and its edge is soft over a fixed share of the box, both as in
    /// PowerPoint's own video (docs/ppt-player/how-it-works.md says what was measured).
    pub fn alpha(self, e: f64, u: f64, v: f64) -> f64 {
        let (u, v) = (u.clamp(0.0, 1.0), v.clamp(0.0, 1.0));
        let (x, y) = ((u - 0.5).abs(), (v - 0.5).abs());
        // Where the point lies on the front's way, how long the way is, and the soft edge.
        let (at, way, soft) = match self.figure {
            Figure::SplitHorizontal => (y, 0.5, 0.072),
            Figure::SplitVertical => (x, 0.5, 0.072),
            Figure::Circle => (x.hypot(y), std::f64::consts::FRAC_1_SQRT_2, 0.1),
            Figure::Box => (x.max(y), 0.5, 0.1),
            Figure::Diamond => (x + y, 1.0, 0.1),
            Figure::Plus => (x.min(y), 0.5, 0.1),
            Figure::WipeFromLeft => (u, 1.0, 0.17),
            Figure::WipeFromRight => (1.0 - u, 1.0, 0.17),
            Figure::WipeFromTop => (v, 1.0, 0.17),
            Figure::WipeFromBottom => (1.0 - v, 1.0, 0.17),
        };
        // Rounding may put a corner a hair before the way begins.
        let at = if self.inward { (way - at).max(0.0) } else { at };
        let front = e * (way + soft) - soft / 2.0;
        ((front - at) / soft + 0.5).clamp(0.0, 1.0)
    }

    /// The cover of one animation, as the visible part grows (entrance) or shrinks (exit).
    fn of(a: &Animation) -> Option<Cover> {
        use Figure::*;
        let exit = match a.class {
            AnimClass::Entrance => false,
            AnimClass::Exit => true,
            _ => return None,
        };
        if a.paragraph.is_some() || a.text_build != TextBuild::AsOne {
            return None;
        }
        let option = a.option.as_str();
        let out = a.preset_subtype == Some(32) || option.ends_with("Out") || option == "out";
        let (figure, inward) = match a.preset_id? {
            // Split goes by PowerPoint's number: craft-pptx names 21 `horzIn` and 26 `vertIn`, the
            // wrong way round, so `option` is not read. A file without the number got it from its
            // filter when it was opened (`inspect::number_splits`).
            16 => match a.preset_subtype {
                Some(26) => (SplitHorizontal, true),
                Some(37) => (SplitVertical, false),
                Some(42) => (SplitHorizontal, false),
                _ => (SplitVertical, true), // 21, Vertical In
            },
            22 => {
                let figure = match option {
                    "l" => WipeFromLeft,
                    "r" => WipeFromRight,
                    "t" => WipeFromTop,
                    _ => WipeFromBottom,
                };
                (figure, false)
            }
            4 => (Box, !out),
            6 => (Circle, !out),
            8 => (Diamond, !out),
            13 => (Plus, !out),
            _ => return None,
        };
        if !exit {
            return Some(Cover { figure, inward });
        }
        // An exit covers the shape the way its name moves, so what is left shrinks the other way
        // round. Not measured: the reference has no such exit.
        let (figure, inward) = match figure {
            WipeFromLeft => (WipeFromRight, false),
            WipeFromRight => (WipeFromLeft, false),
            WipeFromTop => (WipeFromBottom, false),
            WipeFromBottom => (WipeFromTop, false),
            other => (other, !inward),
        };
        Some(Cover { figure, inward })
    }
}

/// The name of an entrance that is still played as a simple stand-in, mostly a fade: the report
/// before the show lists it.
pub(crate) fn not_drawn(a: &Animation) -> Option<&'static str> {
    if a.class != AnimClass::Entrance {
        return None;
    }
    let by_paragraph = a.paragraph.is_some() || a.text_build != TextBuild::AsOne;
    Some(match a.preset_id? {
        3 => "Blinds",
        5 => "Checkerboard",
        9 => "Dissolve",
        14 => "Random Bars",
        18 => "Strips",
        20 => "Wedge",
        21 => "Wheel",
        4 if by_paragraph => "Box by paragraph",
        6 if by_paragraph => "Circle by paragraph",
        8 if by_paragraph => "Diamond by paragraph",
        13 if by_paragraph => "Plus by paragraph",
        16 if by_paragraph => "Split by paragraph",
        _ => return None,
    })
}

/// The covers of each shape: its entrance's and its exit's.
/// shortcut: a shape with two different entrances (or exits) takes the first one's figure for both.
#[derive(Default)]
pub(crate) struct Covers(HashMap<ShapeId, [Option<Cover>; 2]>);

impl Covers {
    /// The cover of `shape` while its crop from the timeline is `clip`, and how much shows.
    pub fn at(&self, shape: ShapeId, clip: Option<[f64; 4]>) -> Option<(Cover, f64)> {
        let [entrance, exit] = *self.0.get(&shape)?;
        // The stand-in entrance wipe crops the right side, the exit wipe the bottom.
        let [_, _, right, bottom] = clip?;
        if right < 1.0 {
            entrance.map(|c| (c, right))
        } else if bottom < 1.0 {
            exit.map(|c| (c, bottom))
        } else {
            None
        }
    }

    pub fn shapes(&self) -> impl Iterator<Item = ShapeId> + '_ {
        self.0.keys().copied()
    }

    /// The slide the timeline is built from, and the covers it stands for. Only a top-level shape
    /// that is drawn into a kept picture can be masked.
    pub fn stand_in(slide: &Slide) -> (Cow<'_, Slide>, Covers) {
        let maskable: Vec<ShapeId> = slide
            .shapes
            .iter()
            .filter(|s| !matches!(&s.kind, ShapeKind::Media(c) if c.video))
            .map(|s| s.id)
            .collect();
        let mut covers = Covers::default();
        let mut stand_in = Cow::Borrowed(slide);
        for (i, a) in slide.animations.iter().enumerate() {
            let Some(cover) = Cover::of(a).filter(|_| maskable.contains(&a.shape)) else { continue };
            let exit = a.class == AnimClass::Exit;
            covers.0.entry(a.shape).or_default()[usize::from(exit)].get_or_insert(cover);
            let wipe = &mut stand_in.to_mut().animations[i];
            wipe.effect = if exit { "wipeOut" } else { "wipe" }.into();
            wipe.option = if exit { "t" } else { "l" }.into();
        }
        (stand_in, covers)
    }
}

/// A slide's timeline with the covers it stands for.
#[derive(Default)]
pub(crate) struct SlideTimeline {
    pub timeline: Timeline,
    pub covers: Covers,
}

impl Deref for SlideTimeline {
    type Target = Timeline;
    fn deref(&self) -> &Timeline {
        &self.timeline
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Figure::*;

    fn all() -> Vec<Cover> {
        [SplitHorizontal, SplitVertical, Circle, Box, Diamond, Plus]
            .into_iter()
            .flat_map(|figure| [false, true].map(|inward| Cover { figure, inward }))
            .chain([WipeFromLeft, WipeFromRight, WipeFromTop, WipeFromBottom].map(|figure| Cover { figure, inward: false }))
            .collect()
    }

    /// Every point of a 21 x 21 grid over the box.
    fn grid() -> impl Iterator<Item = (f64, f64)> {
        (0..=20).flat_map(|i| (0..=20).map(move |j| (f64::from(i) / 20.0, f64::from(j) / 20.0)))
    }

    #[test]
    fn nothing_at_the_start_the_whole_shape_at_the_end_and_no_jump() {
        for cover in all() {
            let mut before = vec![0.0; grid().count()];
            for step in 0..=1000 {
                let e = f64::from(step) / 1000.0;
                for (k, (u, v)) in grid().enumerate() {
                    let a = cover.alpha(e, u, v);
                    assert!(a >= before[k] && a - before[k] < 0.03, "{cover:?} jumps at {e} ({u},{v})");
                    assert!(step != 0 || a == 0.0, "{cover:?} shows ({u},{v}) before it starts");
                    assert!(step != 1000 || a > 0.999, "{cover:?} hides ({u},{v}) at its end");
                    before[k] = a;
                }
            }
        }
    }

    /// For each cover, a point that shows before another one, seen at a quarter, a half and three
    /// quarters of the way. No point is ever dimmed as a whole: the first one is opaque while the
    /// second is not there at all.
    #[test]
    fn the_right_side_shows_first() {
        let cases = [
            (SplitHorizontal, false, (0.1, 0.5), (0.1, 0.02)),
            (SplitHorizontal, true, (0.5, 0.02), (0.5, 0.5)),
            (SplitVertical, false, (0.5, 0.1), (0.02, 0.1)),
            (SplitVertical, true, (0.02, 0.5), (0.5, 0.5)),
            (Circle, false, (0.5, 0.5), (0.02, 0.02)),
            (Circle, true, (0.02, 0.02), (0.5, 0.5)),
            (Box, false, (0.5, 0.5), (0.02, 0.5)),
            (Box, true, (0.02, 0.5), (0.5, 0.5)),
            (Diamond, false, (0.5, 0.5), (0.05, 0.05)),
            (Diamond, true, (0.05, 0.05), (0.5, 0.5)),
            (Plus, false, (0.5, 0.02), (0.02, 0.02)),
            (Plus, true, (0.02, 0.02), (0.5, 0.02)),
            (WipeFromLeft, false, (0.05, 0.5), (0.95, 0.5)),
            (WipeFromRight, false, (0.95, 0.5), (0.05, 0.5)),
            (WipeFromTop, false, (0.5, 0.05), (0.5, 0.95)),
            (WipeFromBottom, false, (0.5, 0.95), (0.5, 0.05)),
        ];
        for (figure, inward, first, last) in cases {
            let cover = Cover { figure, inward };
            for e in [0.25, 0.5, 0.75] {
                let (a, b) = (cover.alpha(e, first.0, first.1), cover.alpha(e, last.0, last.1));
                assert!(a >= b, "{cover:?} at {e}: {a} {b}");
            }
            assert_eq!((cover.alpha(0.25, first.0, first.1), cover.alpha(0.25, last.0, last.1)), (1.0, 0.0), "{cover:?}");
        }
    }

    #[test]
    fn an_exit_leaves_the_way_it_is_named() {
        let cover = |class, preset, subtype, option: &str| {
            let a = Animation { class, preset_id: Some(preset), preset_subtype: subtype, option: option.into(), ..Default::default() };
            Cover::of(&a).expect("a cover")
        };
        // Wiped out from the left: the right part is left.
        assert_eq!(cover(AnimClass::Exit, 22, None, "l").figure, WipeFromRight);
        // Split "in" on the way out closes on the middle: the middle is left.
        assert!(!cover(AnimClass::Exit, 16, Some(21), "").inward);
        assert!(cover(AnimClass::Entrance, 16, Some(21), "").inward);
    }
}
