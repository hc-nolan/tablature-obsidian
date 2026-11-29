import { EditorSelection } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/core/config';
import { type Action, applyAction, applyMeasureBeats, applyStaffBeats, applyTuning, enterAt, enterChord, insertStaff } from '../../src/editor/actions';
import { buildDecorations } from '../../src/editor/decorations';
import { currentStaff, modeField } from '../../src/editor/mode';
import { applyResult, cursor, digits, DOC, domEl, lines, makeState, run, runUndo, STAFF, tabState } from './helpers';

const STD_ROWS = ['e', 'B', 'G', 'D', 'A', 'E'].map((label) => `${label}|---|`);

describe('enterAt', () => {
	it('inserts a guitar staff and enters tab mode off a staff', () => {
		const state = applyResult(makeState(['text'], 0, 0), enterAt(makeState(['text'], 0, 0), DEFAULT_CONFIG));
		expect(state.field(modeField).kind).toBe('tab');
		expect(lines(state).filter((line) => line.includes('|'))).toHaveLength(6);
		expect(cursor(state)).toEqual({ row: 2, col: 2 });
	});

	it('inserts a bass staff when new staves use bass', () => {
		const config = { ...DEFAULT_CONFIG, instrument: 'bass' as const };
		const state = applyResult(makeState(['text'], 0, 0), enterAt(makeState(['text'], 0, 0), config));
		expect(state.field(modeField).kind).toBe('tab');
		expect(lines(state).filter((line) => line.includes('|')).map((line) => line[0])).toEqual(['G', 'D', 'A', 'E']);
	});

	it('names the problem when no staff can be inserted', () => {
		const result = enterAt(makeState(['```js', 'text'], 1, 0), DEFAULT_CONFIG);
		expect(result.notice).toMatch(/closing fence/);
		expect(result.spec).toBeUndefined();
	});

	it('inserts a staff at the cursor inside an existing tab block', () => {
		const doc = ['```tab', 'Verse', ...STAFF, '```'];
		const state = applyResult(makeState(doc, 1, 0), enterAt(makeState(doc, 1, 0), DEFAULT_CONFIG));
		expect(state.field(modeField).kind).toBe('tab');
		// A guitar staff by default, plus the 2 existing rows.
		expect(lines(state).filter((line) => line.includes('|'))).toHaveLength(8);
	});

	it('names the problem on an invalid staff', () => {
		const result = enterAt(makeState(['```', 'e|---|', 'B|----|', '```'], 1, 0), DEFAULT_CONFIG);
		expect(result.notice).toMatch(/line up/);
		expect(result.spec).toBeUndefined();
	});

	it('snaps from a label to the first beat', () => {
		const state = tabState(DOC, 1, 0);
		expect(state.field(modeField).kind).toBe('tab');
		expect(cursor(state)).toEqual({ row: 1, col: 2 });
	});

	it('collapses extra cursors', () => {
		const base = makeState(DOC, 1, 2);
		const from = base.doc.line(3).from;
		const multi = base.update({
			selection: EditorSelection.create([EditorSelection.cursor(base.selection.main.head), EditorSelection.cursor(from)]),
		}).state;
		const entered = applyResult(multi, enterAt(multi, DEFAULT_CONFIG));
		expect(entered.selection.ranges).toHaveLength(1);
	});
});

describe('movement', () => {
	it('stays at the first beat on left', () => {
		expect(cursor(run(tabState(DOC, 1, 2), 'left'))).toEqual({ row: 1, col: 2 });
	});

	it('crosses a bar going right and left', () => {
		const right = run(tabState(DOC, 1, 5), 'right');
		expect(cursor(right)).toEqual({ row: 1, col: 9 });
		expect(cursor(run(right, 'left'))).toEqual({ row: 1, col: 5 });
	});

	it('stops at the staff end, regardless of default measures', () => {
		const config = { ...DEFAULT_CONFIG, measures: 1 };
		const moved = run(tabState(DOC, 1, 5), 'right', config);
		expect(cursor(moved)).toEqual({ row: 1, col: 9 });
		expect(cursor(run(tabState(DOC, 1, 12), 'right'))).toEqual({ row: 1, col: 12 });
	});

	it('moves to the first beat of adjacent measures', () => {
		expect(cursor(run(tabState(DOC, 1, 12), 'prevMeasure'))).toEqual({ row: 1, col: 2 });
		expect(cursor(run(tabState(DOC, 1, 5), 'nextMeasure'))).toEqual({ row: 1, col: 9 });
	});

	it('does not move past the first or last measure', () => {
		expect(cursor(run(tabState(DOC, 1, 5), 'prevMeasure'))).toEqual({ row: 1, col: 5 });
		expect(cursor(run(tabState(DOC, 1, 12), 'nextMeasure'))).toEqual({ row: 1, col: 12 });
	});

	it('moves between strings keeping the position', () => {
		const down = run(tabState(DOC, 1, 5), 'nextString');
		expect(cursor(down)).toEqual({ row: 2, col: 5 });
		expect(cursor(run(down, 'prevString'))).toEqual({ row: 1, col: 5 });
	});

	it('stays put at the document edges', () => {
		expect(cursor(run(tabState(DOC, 2, 2), 'nextString'))).toEqual({ row: 2, col: 2 });
		expect(cursor(run(tabState(DOC, 1, 2), 'prevString'))).toEqual({ row: 1, col: 2 });
	});

	// Review Focus 3
	describe('between staves', () => {
		const small = ['e|---|', 'B|---|'];
		const large = ['e|------|---|', 'B|------|---|', 'G|------|---|'];

		it('lands on the top row of the next staff, clamped to its layout', () => {
			const doc = ['```tab', ...large, '', ...small, '```'];
			const state = run(tabState(doc, 3, 9), 'nextString');
			expect(cursor(state)).toEqual({ row: 5, col: 2 });
			expect(currentStaff(state)?.staff.top).toBe(5);
		});

		it('lands on the bottom row of the previous staff, using its own height', () => {
			const threeAboveTwo = ['```tab', ...large, '', ...small, '```'];
			expect(cursor(run(tabState(threeAboveTwo, 5, 2), 'prevString')).row).toBe(3);
			const twoAboveThree = ['```tab', ...small, '', ...large, '```'];
			expect(cursor(run(tabState(twoAboveThree, 4, 2), 'prevString')).row).toBe(2);
		});

		it('crosses into another block', () => {
			const doc = ['```tab', ...small, '```', 'text', '```', ...small, '```'];
			expect(cursor(run(tabState(doc, 2, 2), 'nextString')).row).toBe(6);
		});

		it('stays with a notice when the next staff is invalid', () => {
			const doc = ['```tab', ...small, '', 'e|---|', 'B|----|', '```'];
			const state = tabState(doc, 2, 2);
			const result = applyAction(state, { type: 'nextString' }, DEFAULT_CONFIG);
			expect(result.notice).toMatch(/line up/);
			expect(cursor(applyResult(state, result))).toEqual({ row: 2, col: 2 });
		});

		it('clears pending when switching staves', () => {
			const doc = ['```tab', ...small, '', ...small, '```'];
			let state = digits(tabState(doc, 2, 2), '1');
			state = run(run(state, 'nextString'), 'prevString');
			expect(lines(digits(state, '2'))[2]).toBe('B|2--|');
		});
	});
});

describe('writing', () => {
	it('builds a double-digit fret from two digits', () => {
		expect(lines(digits(tabState(DOC, 1, 2), '12'))[1]).toBe('e|12----|------|');
	});

	it('keeps the cursor on the cell after writing', () => {
		expect(cursor(digits(tabState(DOC, 1, 5), '12'))).toEqual({ row: 1, col: 5 });
	});

	it('undoes one digit at a time', () => {
		const state = runUndo(digits(tabState(DOC, 1, 2), '12'));
		expect(lines(state)[1]).toBe('e|1-----|------|');
	});

	it('restarts after movement', () => {
		const moved = run(run(digits(tabState(DOC, 1, 2), '1'), 'right'), 'left');
		expect(lines(digits(moved, '2'))[1]).toBe('e|2-----|------|');
	});

	it.each(['24', '20'])('builds the double-digit fret %s', (fret) => {
		expect(lines(digits(tabState(DOC, 1, 2), fret))[1]).toBe(`e|${fret}----|------|`);
	});

	it.each(['0', '3', '4', '9'])('replaces a single %s with the next digit', (first) => {
		expect(lines(digits(tabState(DOC, 1, 2), `${first}5`))[1]).toBe('e|5-----|------|');
	});

	it('restarts on a third digit', () => {
		expect(lines(digits(tabState(DOC, 1, 2), '123'))[1]).toBe('e|3-----|------|');
	});

	it('clears the current cell', () => {
		const written = digits(tabState(DOC, 1, 5), '12');
		expect(lines(run(written, 'clear'))[1]).toBe('e|------|------|');
	});

	it('clears the previous cell and moves onto it, like Backspace in text', () => {
		const written = run(digits(run(digits(tabState(DOC, 1, 2), '0'), 'right'), '1'), 'clearLeft');
		expect(lines(written)[1]).toBe('e|---1--|------|');
		expect(cursor(written)).toEqual({ row: 1, col: 2 });
	});

	it('crosses a bar when clearing left', () => {
		const written = run(run(tabState(DOC, 1, 5), 'right'), 'clearLeft');
		expect(cursor(written)).toEqual({ row: 1, col: 5 });
		const noted = run(digits(tabState(DOC, 1, 5), '7'), 'right');
		expect(lines(run(noted, 'clearLeft'))[1]).toBe('e|------|------|');
	});

	it('does nothing on the first beat', () => {
		const state = digits(tabState(DOC, 1, 2), '5');
		const after = run(state, 'clearLeft');
		expect(lines(after)[1]).toBe('e|5-----|------|');
		expect(cursor(after)).toEqual({ row: 1, col: 2 });
	});

	it('clears pending on clear', () => {
		const state = digits(run(digits(tabState(DOC, 1, 2), '1'), 'clear'), '2');
		expect(lines(state)[1]).toBe('e|2-----|------|');
	});
});

describe('exit', () => {
	it('turns tab mode off silently', () => {
		expect(run(tabState(DOC, 1, 2), 'exit').field(modeField)).toEqual({ kind: 'off', notice: null });
	});
});

describe('pickers', () => {
	it('requests only same-string-count tunings, marking the current one', () => {
		const state = tabState(['```', ...STD_ROWS, '```'], 1, 2);
		const config = { ...DEFAULT_CONFIG, tunings: [...DEFAULT_CONFIG.tunings, { name: 'Bass', strings: ['E', 'A', 'D', 'G'] }] };
		const { request } = applyAction(state, { type: 'pickTuning' }, config);
		expect(request).toEqual({ kind: 'tuning', options: DEFAULT_CONFIG.tunings, current: 'Standard' });
	});

	it('gives a notice when no tuning fits', () => {
		const result = applyAction(tabState(DOC, 1, 2), { type: 'pickTuning' }, DEFAULT_CONFIG);
		expect(result.request).toBeUndefined();
		expect(result.notice).toMatch(/2.string/);
	});

	it('requests beats, starting from the current measure', () => {
		const { request } = applyAction(tabState(DOC, 1, 9), { type: 'pickBeats' }, DEFAULT_CONFIG);
		expect(request).toEqual({ kind: 'beats', current: 2, scope: 'measure', measures: 1 });
	});

	it('requests beats for the selected measures', () => {
		let state = run(tabState(DOC, 1, 9), 'toggleSelect');
		state = run(state, 'prevMeasure');
		const { request } = applyAction(state, { type: 'pickBeats' }, DEFAULT_CONFIG);
		expect(request).toEqual({ kind: 'beats', current: 2, scope: 'measure', measures: 2 });
	});

	it('requests beats for the whole staff', () => {
		const { request } = applyAction(tabState(DOC, 1, 9), { type: 'pickStaffBeats' }, DEFAULT_CONFIG);
		expect(request).toEqual({ kind: 'beats', current: 2, scope: 'staff', measures: 2 });
	});
});

describe('applyMeasureBeats', () => {
	// Measures of different widths are how a staff changes time signature.
	const MIXED_BEATS = ['```tab', 'e|------------|------------|', 'B|------------|------------|', '```'];

	it('resizes only the cursor measure', () => {
		const state = applyResult(tabState(MIXED_BEATS, 1, 5), applyMeasureBeats(tabState(MIXED_BEATS, 1, 5), 2));
		expect(lines(state).slice(1, 3)).toEqual(['e|------|------------|', 'B|------|------------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 5 });
	});

	it('resizes a later measure and keeps the earlier one', () => {
		const state = applyResult(tabState(MIXED_BEATS, 1, 15), applyMeasureBeats(tabState(MIXED_BEATS, 1, 15), 3));
		expect(lines(state).slice(1, 3)).toEqual(['e|------------|---------|', 'B|------------|---------|']);
	});

	it('resizes every selected measure and leaves the rest alone', () => {
		const doc = ['```tab', 'e|------|------------|---|', 'B|------|------------|---|', '```'];
		let state = run(tabState(doc, 1, 9), 'toggleSelect');
		state = run(state, 'selectNextMeasure');
		state = applyResult(state, applyMeasureBeats(state, 2));
		expect(lines(state).slice(1, 3)).toEqual(['e|------|------|------|', 'B|------|------|------|']);
		expect(state.field(modeField)).toMatchObject({ kind: 'tab', selectFrom: null });
	});
});

describe('applyStaffBeats', () => {
	it('clamps the cursor when the measures shrink', () => {
		const state = applyResult(tabState(DOC, 2, 5), applyStaffBeats(tabState(DOC, 2, 5), 1));
		expect(lines(state).slice(1, 3)).toEqual(['e|---|---|', 'B|---|---|']);
		expect(cursor(state)).toEqual({ row: 2, col: 2 });
	});

	it('keeps the cursor on the same position when the measures grow', () => {
		const state = applyResult(tabState(DOC, 1, 12), applyStaffBeats(tabState(DOC, 1, 12), 3));
		expect(cursor(state)).toEqual({ row: 1, col: 15 });
		expect(lines(state)[1]).toBe('e|---------|---------|');
	});
});

describe('copy and paste', () => {
	const NOTED = ['```tab', 'e|5-----|7-----|------|', 'B|------|------|------|', '```'];

	it('copies the current measure and pastes it after the cursor measure', () => {
		const start = tabState(NOTED, 1, 2);
		const { copied, notice } = applyAction(start, { type: 'copy' }, DEFAULT_CONFIG);
		expect(copied).toEqual(['5-----', '------']);
		expect(notice).toBe('Copied 1 measure.');
		const at = run(run(start, 'nextMeasure'), 'nextMeasure');
		const state = applyResult(at, applyAction(at, { type: 'paste' }, DEFAULT_CONFIG, copied));
		expect(lines(state).slice(1, 3)).toEqual(['e|5-----|7-----|------|5-----|', 'B|------|------|------|------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 23 });
	});

	it('copies every measure between the selection start and the cursor', () => {
		let state = run(tabState(NOTED, 1, 9), 'toggleSelect');
		state = run(state, 'prevMeasure');
		expect(applyAction(state, { type: 'copy' }, DEFAULT_CONFIG).copied).toEqual(['5-----|7-----', '------|------']);
	});

	it('starts a selection with shift-select and extends it by a measure', () => {
		let state = run(tabState(NOTED, 1, 2), 'selectNextMeasure');
		state = run(state, 'selectNextMeasure');
		expect(cursor(state)).toEqual({ row: 1, col: 16 });
		const { copied, notice } = applyAction(state, { type: 'copy' }, DEFAULT_CONFIG);
		expect(copied).toHaveLength(2);
		expect(notice).toBe('Copied 3 measures.');
	});

	it('clears the selection after copying', () => {
		let state = run(run(tabState(NOTED, 1, 2), 'toggleSelect'), 'nextMeasure');
		state = run(state, 'copy');
		expect(state.field(modeField)).toMatchObject({ selectFrom: null });
	});

	it('cancels the selection on Esc before exiting', () => {
		let state = run(tabState(NOTED, 1, 2), 'toggleSelect');
		state = run(state, 'exit');
		expect(state.field(modeField)).toMatchObject({ kind: 'tab', selectFrom: null });
		expect(run(state, 'exit').field(modeField).kind).toBe('off');
	});

	it('pastes as one undo step', () => {
		const start = tabState(NOTED, 1, 2);
		const pasted = applyResult(start, applyAction(start, { type: 'paste' }, DEFAULT_CONFIG, ['1--', '---']));
		expect(lines(runUndo(pasted))).toEqual(NOTED);
	});

	it('pastes a measure of another width, keeping the bars lined up', () => {
		const SHORT = ['```tab', 'e|------|9--|', 'B|------|---|', '```'];
		const { copied } = applyAction(tabState(SHORT, 1, 9), { type: 'copy' }, DEFAULT_CONFIG);
		const at = run(tabState(SHORT, 1, 9), 'prevMeasure');
		const state = applyResult(at, applyAction(at, { type: 'paste' }, DEFAULT_CONFIG, copied));
		expect(lines(state).slice(1, 3)).toEqual(['e|------|9--|9--|', 'B|------|---|---|']);
	});

	it('deletes the current measure and stays on the measure that takes its place', () => {
		const state = run(tabState(NOTED, 1, 2), 'deleteMeasures');
		expect(lines(state).slice(1, 3)).toEqual(['e|7-----|------|', 'B|------|------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 2 });
	});

	it('deletes the selected measures and lands on the new last measure', () => {
		let state = run(tabState(NOTED, 1, 16), 'selectPrevMeasure');
		state = run(state, 'deleteMeasures');
		expect(lines(state).slice(1, 3)).toEqual(['e|5-----|', 'B|------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 2 });
		expect(state.field(modeField)).toMatchObject({ kind: 'tab', selectFrom: null });
	});

	it('refuses to delete every measure', () => {
		const result = applyAction(tabState(['```tab', 'e|---|', 'B|---|', '```'], 1, 2), { type: 'deleteMeasures' }, DEFAULT_CONFIG);
		expect(result.notice).toMatch(/at least one measure/);
	});

	it('explains when nothing has been copied', () => {
		expect(applyAction(tabState(NOTED, 1, 2), { type: 'paste' }, DEFAULT_CONFIG).notice).toMatch(/Nothing copied/);
	});

	it('refuses to paste onto a staff with a different string count', () => {
		const result = applyAction(tabState(NOTED, 1, 2), { type: 'paste' }, DEFAULT_CONFIG, ['---', '---', '---']);
		expect(result.notice).toMatch(/3 strings/);
		expect(result.spec).toBeUndefined();
	});
});

describe('technique', () => {
	const bend = { type: 'technique', technique: 'b' } as const;

	it('writes a quick bend and its target in one cell', () => {
		const bent = run(digits(tabState(DOC, 1, 2), '7'), bend);
		expect(lines(digits(bent, '9'))[1]).toBe('e|7b9---|------|');
		expect(cursor(bent)).toEqual({ row: 1, col: 2 });
	});

	it('marks a double-digit fret without a target', () => {
		const bent = run(digits(tabState(DOC, 1, 2), '13'), bend);
		expect(lines(bent)[1]).toBe('e|13b---|------|');
		expect(lines(digits(bent, '5'))[1]).toBe('e|5-----|------|');
	});

	it('ends a pending double-digit fret, so the next digit is the target', () => {
		const bent = run(digits(tabState(DOC, 1, 2), '1'), bend);
		expect(lines(digits(bent, '3'))[1]).toBe('e|1b3---|------|');
	});

	it('gives a notice on an empty cell and leaves the staff alone', () => {
		const state = tabState(DOC, 1, 2);
		const result = applyAction(state, bend, DEFAULT_CONFIG);
		expect(result.notice).toMatch(/fret first/);
		expect(result.spec).toBeUndefined();
	});
});

describe('toggleRepeat', () => {
	it('repeats the current measure and keeps the cursor on its cell', () => {
		const state = run(tabState(DOC, 1, 2), 'toggleRepeat');
		expect(lines(state).slice(1, 3)).toEqual(['e|:------:|------|', 'B|:------:|------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 3 });
	});

	it('repeats the selected measures', () => {
		const selected = run(run(tabState(DOC, 1, 2), 'toggleSelect'), 'nextMeasure');
		expect(lines(run(selected, 'toggleRepeat'))[1]).toBe('e|:------|------:|');
	});

	it('removes the repeat on a second press, in one undo step each', () => {
		const once = run(tabState(DOC, 1, 2), 'toggleRepeat');
		expect(lines(run(once, 'toggleRepeat'))).toEqual(DOC);
		expect(lines(runUndo(once))).toEqual(DOC);
	});
});

describe('applyTuning', () => {
	it('relabels and keeps the same position when labels get wider', () => {
		const start = tabState(DOC, 1, 5);
		const state = applyResult(start, applyTuning(start, { name: 'Wide', strings: ['Eb', 'e'] }));
		expect(lines(state).slice(1, 3)).toEqual(['e |------|------|', 'Eb|------|------|']);
		expect(cursor(state)).toEqual({ row: 1, col: 6 });
		expect(state.field(modeField).kind).toBe('tab');
		expect(currentStaff(state)?.pos).toEqual({ measure: 0, beat: 1 });
		const mode = state.field(modeField);
		expect(mode.kind !== 'off' && mode.staffFrom).toBe(state.doc.line(2).from);
	});

	it('undoes in one step', () => {
		const start = tabState(DOC, 1, 5);
		const state = applyResult(start, applyTuning(start, { name: 'Wide', strings: ['Eb', 'e'] }));
		expect(lines(runUndo(state))).toEqual(DOC);
	});
});

describe('insertStaff', () => {
	it('uses the first tuning and enters tab mode off a staff', () => {
		const state = applyResult(makeState(['text'], 0, 0), insertStaff(makeState(['text'], 0, 0), DEFAULT_CONFIG));
		expect(state.field(modeField).kind).toBe('tab');
		expect(lines(state)).toHaveLength(9);
		expect(lines(state)[2]?.startsWith('e|---')).toBe(true);
		expect(lines(state)[7]?.startsWith('E|---')).toBe(true);
		expect(cursor(state)).toEqual({ row: 2, col: 2 });
	});

	it('copies the current staff labels on newStaff', () => {
		const config = { ...DEFAULT_CONFIG, beats: 1, measures: 1 };
		const state = run(tabState(DOC, 2, 5), 'newStaff', config);
		expect(lines(state)).toEqual(['```tab', ...STAFF, '', '', 'e|---|', 'B|---|', '```']);
		expect(cursor(state)).toEqual({ row: 5, col: 2 });
		expect(currentStaff(state)?.staff.top).toBe(5);
	});

	it('gives a notice in an unclosed non-tab block and changes nothing', () => {
		const state = makeState(['```python', 'x'], 1, 0);
		const result = insertStaff(state, DEFAULT_CONFIG);
		expect(result.notice).toMatch(/close/i);
		expect(result.spec).toBeUndefined();
	});
});

describe('chord mode', () => {
	const config = {
		...DEFAULT_CONFIG,
		chords: {
			default: {
				Alpha: ['0', '2'],
				Beta: ['12', '0'],
				Gamma: ['x', '3'],
			},
		},
	};
	const chordState = (name = 'Alpha') => {
		const start = tabState(DOC, 1, 5);
		return applyResult(start, enterChord(start, name, config));
	};
	const chord = (state: ReturnType<typeof chordState>) => {
		const mode = state.field(modeField);
		return mode.kind === 'off' ? null : mode.chord;
	};
	const runC = (state: ReturnType<typeof chordState>, type: Action['type']) => run(state, type, config);

	it('gives a notice from pickShape when nothing fits, staying in tab mode', () => {
		const start = tabState(DOC, 1, 5);
		const result = applyAction(start, { type: 'pickShape' }, DEFAULT_CONFIG);
		expect(result.notice).toMatch(/shape/i);
		expect(result.request).toBeUndefined();
		expect(applyResult(start, result).field(modeField).kind).toBe('tab');
	});

	it('requests shape names in sorted order', () => {
		const { request } = applyAction(tabState(DOC, 1, 5), { type: 'pickShape' }, config);
		expect(request).toEqual({ kind: 'shape', names: ['Alpha', 'Beta', 'Gamma'] });
	});

	it('enters on the named shape at root 0', () => {
		const state = chordState('Beta');
		expect(state.field(modeField).kind).toBe('chord');
		expect(chord(state)).toMatchObject({ index: 1, root: 0, names: ['Alpha', 'Beta', 'Gamma'] });
	});

	it('wraps through shapes in both directions', () => {
		expect(chord(runC(chordState('Gamma'), 'nextShape'))?.index).toBe(0);
		expect(chord(runC(chordState('Alpha'), 'prevShape'))?.index).toBe(2);
	});

	it('keeps the root at 0 or above', () => {
		expect(chord(runC(chordState(), 'rootDown'))?.root).toBe(0);
	});

	it('caps the root so no fret exceeds 99', () => {
		let state = chordState('Beta');
		for (let i = 0; i < 100; i++) state = runC(state, 'rootUp');
		expect(chord(state)?.root).toBe(87);
	});

	it('clamps the root when moving to a shape with a lower cap', () => {
		let state = chordState('Alpha');
		for (let i = 0; i < 100; i++) state = runC(state, 'rootUp');
		expect(chord(state)?.root).toBe(97);
		expect(chord(runC(state, 'nextShape'))?.root).toBe(87);
	});

	it('writes the voicing at the root and stays in chord mode', () => {
		const state = runC(runC(chordState(), 'rootUp'), 'writeChord');
		expect(lines(state).slice(1, 3)).toEqual(['e|---3--|------|', 'B|---1--|------|']);
		expect(state.field(modeField).kind).toBe('chord');
		expect(cursor(state)).toEqual({ row: 1, col: 5 });
	});

	it('writes x for a muted string', () => {
		const state = runC(chordState('Gamma'), 'writeChord');
		expect(lines(state).slice(1, 3)).toEqual(['e|---3--|------|', 'B|---x--|------|']);
	});

	it('clears every string on the beat and stays in chord mode', () => {
		const state = runC(runC(chordState(), 'writeChord'), 'clear');
		expect(lines(state)).toEqual(DOC);
		expect(state.field(modeField).kind).toBe('chord');
		expect(cursor(state)).toEqual({ row: 1, col: 5 });
	});

	it('clears every string on the previous beat and moves onto it', () => {
		const written = runC(runC(chordState(), 'writeChord'), 'right');
		const state = runC(written, 'clearLeft');
		expect(lines(state)).toEqual(DOC);
		expect(cursor(state)).toEqual({ row: 1, col: 5 });
		expect(state.field(modeField).kind).toBe('chord');
	});

	it('still clears a single cell in tab mode', () => {
		const written = runC(runC(chordState(), 'writeChord'), 'exit');
		expect(lines(run(written, 'clear')).slice(1, 3)).toEqual(['e|------|------|', 'B|---0--|------|']);
	});

	it('undoes a whole chord in one step', () => {
		expect(lines(runUndo(runC(chordState(), 'writeChord')))).toEqual(DOC);
	});

	it('returns to tab mode on exit', () => {
		const state = runC(chordState(), 'exit');
		expect(state.field(modeField).kind).toBe('tab');
		expect(chord(state)).toBeNull();
	});

	it('moves between strings and stays in chord mode', () => {
		const state = runC(chordState(), 'nextString');
		expect(cursor(state)).toEqual({ row: 2, col: 5 });
		expect(state.field(modeField).kind).toBe('chord');
	});

	describe('when the staff changes row count', () => {
		const ROW = 'G|------|------|\n';

		it('falls back to tab mode when a row is added', () => {
			const start = chordState();
			const next = start.update({ changes: { from: start.doc.line(3).from, insert: ROW } }).state;
			expect(next.field(modeField).kind).toBe('tab');
			expect(chord(next)).toBeNull();
			expect(() => buildDecorations(next, config, domEl)).not.toThrow();
		});

		it('falls back to tab mode when a row is removed', () => {
			const doc = ['```tab', ...STAFF, ROW.trim(), '```'];
			const three = { ...config, chords: { default: { Tri: ['0', '1', '2'] } } };
			const base = tabState(doc, 1, 5);
			const start = applyResult(base, enterChord(base, 'Tri', three));
			const line = start.doc.line(4);
			const next = start.update({ changes: { from: line.from - 1, to: line.to } }).state;
			expect(next.field(modeField).kind).toBe('tab');
			expect(chord(next)).toBeNull();
		});
	});

	describe('moving to another staff', () => {
		const three = ['e|---|', 'B|---|', 'G|---|'];

		it('falls back to tab mode with a notice when no shape fits', () => {
			const doc = ['```tab', ...STAFF, '', ...three, '```'];
			const start = tabState(doc, 2, 5);
			const entered = applyResult(start, enterChord(start, 'Alpha', config));
			const result = applyAction(entered, { type: 'nextString' }, config);
			expect(result.notice).toMatch(/shape/i);
			const state = applyResult(entered, result);
			expect(state.field(modeField).kind).toBe('tab');
			expect(cursor(state).row).toBe(4);
		});

		it('re-resolves shapes for the new staff, keeping the name if it exists', () => {
			const doc = ['```tab', ...STAFF, '', 'e|---|', 'E|---|', '```'];
			const tuned = {
				...config,
				tunings: [{ name: 'Low', strings: ['E', 'e'] }],
				chords: { ...config.chords, Low: { Delta: ['1', '1'] } },
			};
			const start = tabState(doc, 2, 5);
			const entered = applyResult(start, enterChord(start, 'Beta', tuned));
			const state = run(entered, 'nextString', tuned);
			expect(state.field(modeField).kind).toBe('chord');
			const next = chord(state);
			expect(next?.names).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
			expect(next?.names[next.index]).toBe('Beta');
		});
	});
});

describe('swapInstrument', () => {
	const GUITAR = ['```tab', ...['e', 'B', 'G', 'D', 'A', 'E'].map((l) => `${l}|------|`), '```'];

	it('converts guitar to bass and back, staying on the same string', () => {
		const bass = run(tabState(GUITAR, 6, 2), 'swapInstrument');
		expect(lines(bass).slice(1, 5)).toEqual(['G|------|', 'D|------|', 'A|------|', 'E|------|']);
		expect(cursor(bass)).toEqual({ row: 4, col: 2 });
		expect(bass.field(modeField).kind).toBe('tab');

		const guitar = run(bass, 'swapInstrument');
		expect(lines(guitar)).toEqual(GUITAR);
		expect(cursor(guitar)).toEqual({ row: 6, col: 2 });
	});

	it('moves to the highest remaining string when the current one is removed', () => {
		expect(cursor(run(tabState(GUITAR, 1, 2), 'swapInstrument'))).toEqual({ row: 1, col: 2 });
	});

	it('refuses when a removed string has notes, and is undoable otherwise', () => {
		const noted = ['```tab', 'e|5-----|', ...GUITAR.slice(2)];
		const result = applyAction(tabState(noted, 3, 2), { type: 'swapInstrument' }, DEFAULT_CONFIG);
		expect(result.notice).toMatch(/notes/);
		expect(result.spec).toBeUndefined();

		expect(lines(runUndo(run(tabState(GUITAR, 3, 2), 'swapInstrument')))).toEqual(GUITAR);
	});
});

describe('insertStaff above an existing staff', () => {
	const NOTE = ['```tab', 'Verse', ...STAFF, '```'];
	const sameLayout = { ...DEFAULT_CONFIG, beats: 2, measures: 2, tunings: [{ name: 'T', strings: ['B', 'e'] }] };

	it('keeps 2 blank lines after the new staff when the layouts match', () => {
		const state = run(makeState(NOTE, 1, 0), 'newStaff', sameLayout);
		expect(lines(state)).toEqual(['```tab', 'Verse', '', '', ...STAFF, '', '', ...STAFF, '```']);
		expect(currentStaff(state)?.staff.rows).toHaveLength(2);
		expect(cursor(state)).toEqual({ row: 4, col: 2 });
	});

	it('stays usable when the layouts differ', () => {
		const state = run(makeState(NOTE, 1, 0), 'newStaff');
		expect(currentStaff(state)?.staff.rows).toHaveLength(6);
		expect(lines(digits(state, '7'))[4]).toMatch(/^e\|7-/);
	});

	it('puts the new staff directly below the opening fence and separates it from the existing one', () => {
		const state = run(makeState(DOC, 0, 0), 'newStaff', sameLayout);
		expect(lines(state)).toEqual(['```tab', ...STAFF, '', '', ...STAFF, '```']);
	});
});
