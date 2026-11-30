import { describe, expect, it } from 'vitest';
import {
	clampPos,
	clearCell,
	colToPos,
	generateStaff,
	isStaffLine,
	type LineEdit,
	parseBeatCount,
	parseStaff,
	posToCol,
	relabel,
	restring,
	setMeasuresBeats,
	setStaffBeats,
	copyMeasures,
	pasteMeasures,
	deleteMeasures,
	repeatSpans,
	toggleRepeat,
	toggleTechnique,
	type Staff,
	type Technique,
	staffLabelsLowToHigh,
	writeFret,
} from '../../src/core/staff';

function parsed(rows: string[], top = 0): Staff {
	const result = parseStaff(rows, top);
	if (!result.ok) throw new Error(result.problem);
	return result.staff;
}

const BAR = `|${'-'.repeat(12)}`;
const STANDARD = ['e', 'B', 'G', 'D', 'A', 'E'].map((label) => `${label}${BAR}${BAR}${BAR}|`);
const MIXED = ['e|------|---|', 'B|------|---|'];

describe('isStaffLine', () => {
	it.each([
		['e|---|', true],
		['Bb  |---|---|  ', true],
		['F#4|---|', true],
		['| a | b |', false],
		['Label1|---|', false],
		['e|---', false],
		['longer | words |', false],
		['', false],
		['  e|---|', false],
	])('%j → %s', (line, expected) => {
		expect(isStaffLine(line)).toBe(expected);
	});
});

describe('parseStaff', () => {
	it('reads measures with differing beat counts', () => {
		const staff = parsed(MIXED, 10);
		expect(staff.top).toBe(10);
		expect(staff.measures).toEqual([
			{ start: 2, beats: 2, repeatStart: false, repeatEnd: false },
			{ start: 9, beats: 1, repeatStart: false, repeatEnd: false },
		]);
	});

	it('trims padded labels', () => {
		expect(parsed(['e |---|', 'Eb|---|']).labels).toEqual(['e', 'Eb']);
	});

	it('accepts trailing whitespace on a row', () => {
		expect(parsed(['e|---|  ', 'B|---|']).measures).toHaveLength(1);
	});

	it('reads beats from the text for a wide measure', () => {
		const staff = parsed(STANDARD);
		expect(staff.measures.map((m) => m.beats)).toEqual([4, 4, 4]);
	});

	it('rejects rows whose bars do not line up, naming the row', () => {
		const result = parseStaff(['e|---|', 'B|----|'], 10);
		expect(result).toMatchObject({ ok: false, row: 11 });
		expect(!result.ok && result.problem).toMatch(/line up/);
		expect(!result.ok && result.problem).toMatch(/row 2/);
	});

	it('rejects a measure width that is not a multiple of 3', () => {
		const result = parseStaff(['e|----|', 'B|----|'], 10);
		expect(result).toMatchObject({ ok: false, row: 10 });
		expect(!result.ok && result.problem).toMatch(/multiple of 3/);
	});

	it('rejects an empty measure', () => {
		expect(parseStaff(['e||', 'B||'], 0).ok).toBe(false);
	});
});

describe('colToPos', () => {
	const staff = parsed(MIXED);

	it('snaps the label and first bar to the first beat', () => {
		expect(colToPos(staff, 0)).toEqual({ measure: 0, beat: 0 });
		expect(colToPos(staff, 1)).toEqual({ measure: 0, beat: 0 });
	});

	it('maps every character of a beat to that beat', () => {
		for (const col of [5, 6, 7]) expect(colToPos(staff, col)).toEqual({ measure: 0, beat: 1 });
	});

	it('snaps a bar to the first beat of the following measure', () => {
		expect(colToPos(staff, 8)).toEqual({ measure: 1, beat: 0 });
	});

	it('snaps the final bar and past-the-end to the last beat', () => {
		expect(colToPos(staff, 12)).toEqual({ measure: 1, beat: 0 });
		expect(colToPos(staff, 99)).toEqual({ measure: 1, beat: 0 });
	});
});

describe('posToCol', () => {
	it('matches the Neovim layout for a 4-beat staff', () => {
		const staff = parsed(STANDARD);
		expect(posToCol(staff, { measure: 0, beat: 0 })).toBe(2);
		expect(posToCol(staff, { measure: 0, beat: 2 })).toBe(8);
		expect(posToCol(staff, { measure: 1, beat: 0 })).toBe(15);
		expect(posToCol(staff, { measure: 2, beat: 0 })).toBe(28);
	});

	it('accounts for a wider earlier measure', () => {
		expect(posToCol(parsed(MIXED), { measure: 1, beat: 0 })).toBe(9);
	});

	it('round-trips with colToPos', () => {
		const staff = parsed(STANDARD);
		for (const pos of [{ measure: 0, beat: 0 }, { measure: 0, beat: 3 }, { measure: 1, beat: 3 }]) {
			expect(colToPos(staff, posToCol(staff, pos))).toEqual(pos);
		}
	});
});

describe('clampPos', () => {
	const staff = parsed(MIXED);

	it('clamps measure and beat to the staff', () => {
		expect(clampPos(staff, { measure: 5, beat: 3 })).toEqual({ measure: 1, beat: 0 });
		expect(clampPos(staff, { measure: 0, beat: 9 })).toEqual({ measure: 0, beat: 1 });
		expect(clampPos(staff, { measure: -1, beat: -1 })).toEqual({ measure: 0, beat: 0 });
	});
});

function apply(rows: string[], edits: LineEdit[], top = 0): string[] {
	const out = [...rows];
	for (const edit of edits) {
		const i = edit.row - top;
		const row = out[i] as string;
		out[i] = row.slice(0, edit.from) + edit.insert + row.slice(edit.to);
	}
	return out;
}

describe('writeFret', () => {
	const pos = { measure: 0, beat: 0 };
	const on = (row: string) => parsed([row, 'B|---------|']);

	it.each(['1', '2'])('writes a single %s and sets pending', (digit) => {
		const { edit, pending } = writeFret(on('e|---------|'), 0, pos, digit, false);
		expect(apply(['e|---------|'], [edit])[0]).toBe(`e|${digit}--------|`);
		expect(pending).toBe(true);
	});

	it.each(['0', '3', '5', '9'])('writes a single %s without setting pending', (digit) => {
		const { edit, pending } = writeFret(on('e|---------|'), 0, pos, digit, false);
		expect(apply(['e|---------|'], [edit])[0]).toBe(`e|${digit}--------|`);
		expect(pending).toBe(false);
	});

	it('makes a double-digit fret when pending and clears pending', () => {
		const { edit, pending } = writeFret(on('e|2--------|'), 0, pos, '4', true);
		expect(apply(['e|2--------|'], [edit])[0]).toBe('e|24-------|');
		expect(pending).toBe(false);
	});

	it('replaces a digit other than 1 or 2 even when pending', () => {
		const { edit, pending } = writeFret(on('e|5--------|'), 0, pos, '2', true);
		expect(apply(['e|5--------|'], [edit])[0]).toBe('e|2--------|');
		expect(pending).toBe(true);
	});

	it('overwrites a double-digit fret when not pending', () => {
		const { edit, pending } = writeFret(on('e|12-------|'), 0, pos, '1', false);
		expect(apply(['e|12-------|'], [edit])[0]).toBe('e|1--------|');
		expect(pending).toBe(true);
	});

	it('treats pending on a non-digit cell as a fresh write', () => {
		const { edit, pending } = writeFret(on('e|-x-------|'), 0, pos, '7', true);
		expect(apply(['e|-x-------|'], [edit])[0]).toBe('e|7--------|');
		expect(pending).toBe(false);
	});

	it.each(['b', '/', '\\'])('writes the target after a single-digit fret marked %s', (mark) => {
		const row = `e|7${mark}-------|`;
		const { edit, pending } = writeFret(on(row), 0, pos, '9', true);
		expect(apply([row], [edit])[0]).toBe(`e|7${mark}9------|`);
		expect(pending).toBe(false);
	});

	it.each([
		['e|5h-------|', '7', 'e|5h7------|'],
		['e|5h-------|', '3', 'e|5p3------|'],
		['e|7p-------|', '9', 'e|7h9------|'],
		['e|7p-------|', '7', 'e|7p7------|'],
	])('picks a hammer-on or pull-off from the target: %s then %s', (row, digit, expected) => {
		const { edit } = writeFret(on(row), 0, pos, digit, false);
		expect(apply([row], [edit])[0]).toBe(expected);
	});

	it.each(['e|7b9------|', 'e|13b------|'])('replaces a marked fret that has no room for a target: %s', (row) => {
		const { edit } = writeFret(on(row), 0, pos, '5', false);
		expect(apply([row], [edit])[0]).toBe('e|5--------|');
	});

	it('targets the given string and beat, offset by the staff top', () => {
		const staff = parsed(['e|---------|', 'B|---------|'], 20);
		const { edit } = writeFret(staff, 1, { measure: 0, beat: 1 }, '9', false);
		expect(edit.row).toBe(21);
		expect(apply(staff.rows, [edit], 20)).toEqual(['e|---------|', 'B|---9-----|']);
	});
});

describe('clearCell', () => {
	const pos = { measure: 0, beat: 0 };

	it('clears both digits of a double-digit fret', () => {
		const rows = ['e|12-------|', 'B|---------|'];
		expect(apply(rows, [clearCell(parsed(rows), 0, pos)])[0]).toBe('e|---------|');
	});

	it('clears a slide or bend along with the fret', () => {
		const rows = ['e|12b------|', 'B|---------|'];
		expect(apply(rows, [clearCell(parsed(rows), 0, pos)])[0]).toBe('e|---------|');
	});
});

describe('setStaffBeats', () => {
	it('grows every measure on every row, preserving notes', () => {
		const rows = ['e|5--|2--|', 'B|---|---|'];
		expect(apply(rows, setStaffBeats(parsed(rows), 2))).toEqual(['e|5-----|2-----|', 'B|------|------|']);
	});

	it('shrinks every measure by dropping trailing beats, even with content', () => {
		const rows = ['e|5--2--|---7--|', 'B|------|------|'];
		expect(apply(rows, setStaffBeats(parsed(rows), 1))).toEqual(['e|5--|---|', 'B|---|---|']);
	});

	it('evens out measures of different sizes', () => {
		const rows = ['e|---|5-----|---------|', 'B|---|------|---------|'];
		const result = parseStaff(apply(rows, setStaffBeats(parsed(rows), 2)), 0);
		expect(result.ok && result.staff.measures.map((m) => m.beats)).toEqual([2, 2, 2]);
		expect(result.ok && result.staff.rows[0]).toBe('e|------|5-----|------|');
	});

	it('produces no edits when every measure already has the count', () => {
		const rows = ['e|---|---|', 'B|---|---|'];
		expect(setStaffBeats(parsed(rows), 1)).toEqual([]);
	});
});

describe('setMeasuresBeats', () => {
	it('grows one measure on every row, leaving the others alone', () => {
		const rows = ['e|5--|2--|', 'B|---|---|'];
		expect(apply(rows, setMeasuresBeats(parsed(rows), 0, 0, 2))).toEqual(['e|5-----|2--|', 'B|------|---|']);
	});

	it('shrinks one measure by dropping trailing beats, even with content', () => {
		const rows = ['e|5--2--|---7--|', 'B|------|------|'];
		expect(apply(rows, setMeasuresBeats(parsed(rows), 0, 0, 1))).toEqual(['e|5--|---7--|', 'B|---|------|']);
	});

	it('keeps the bars between measures where they were', () => {
		const rows = ['e|------|5-----|', 'B|------|------|'];
		const edited = apply(rows, setMeasuresBeats(parsed(rows), 1, 1, 3));
		expect(edited).toEqual(['e|------|5--------|', 'B|------|---------|']);
		expect(parsed(edited).measures.map((m) => m.beats)).toEqual([2, 3]);
	});

	it('gives a range of measures the same count, keeping bars and notes', () => {
		const rows = ['e|5--|---|2--|7---5-|', 'B|---|---|---|------|'];
		const edited = apply(rows, setMeasuresBeats(parsed(rows), 1, 2, 2));
		const staff = parsed(edited);
		expect(staff.measures.map((m) => m.beats)).toEqual([1, 2, 2, 2]);
		// The bar between the two resized measures survives, and the measures either side are untouched.
		expect(staff.rows[0]).toBe('e|5--|------|2-----|7---5-|');
		expect(copyMeasures(staff, 1, 2)).toEqual(['------|2-----', '------|------']);
	});

	it('produces no edits when every measure in the range already has the count', () => {
		const rows = ['e|---|---|', 'B|---|---|'];
		expect(setMeasuresBeats(parsed(rows), 0, 0, 1)).toEqual([]);
	});

	it('produces no edits for a measure that is not there', () => {
		const rows = ['e|---|---|', 'B|---|---|'];
		expect(setMeasuresBeats(parsed(rows), 4, 4, 2)).toEqual([]);
	});
});

describe('copyMeasures', () => {
	it('copies one measure per row', () => {
		const rows = ['e|5--|2--|', 'B|---|3--|'];
		expect(copyMeasures(parsed(rows), 1, 1)).toEqual(['2--', '3--']);
	});

	it('copies a range with the bars between measures', () => {
		const rows = ['e|5--|2--|7--|', 'B|---|3--|---|'];
		expect(copyMeasures(parsed(rows), 0, 1)).toEqual(['5--|2--', '---|3--']);
	});
});

describe('pasteMeasures', () => {
	it('inserts the copied measures after the target measure', () => {
		const rows = ['e|5--|2--|', 'B|---|---|'];
		const result = pasteMeasures(parsed(rows), 0, ['7--|8--', '---|---']);
		expect(result.ok && apply(rows, result.edits)).toEqual(['e|5--|7--|8--|2--|', 'B|---|---|---|---|']);
	});

	it('appends after the last measure', () => {
		const rows = ['e|5--|', 'B|---|'];
		const result = pasteMeasures(parsed(rows), 0, ['5--', '---']);
		expect(result.ok && apply(rows, result.edits)).toEqual(['e|5--|5--|', 'B|---|---|']);
	});

	it('refuses measures copied from a staff with a different string count', () => {
		const result = pasteMeasures(parsed(['e|---|', 'B|---|']), 0, ['---', '---', '---']);
		expect(result).toEqual({ ok: false, problem: 'The copied measures have 3 strings, but this staff has 2.' });
	});
});

describe('deleteMeasures', () => {
	const rows = ['e|1--|2--|3--|', 'B|---|---|---|'];

	it('removes a middle measure and one bar', () => {
		const result = deleteMeasures(parsed(rows), 1, 1);
		expect(result.ok && apply(rows, result.edits)).toEqual(['e|1--|3--|', 'B|---|---|']);
	});

	it('removes the first measures', () => {
		const result = deleteMeasures(parsed(rows), 0, 1);
		expect(result.ok && apply(rows, result.edits)).toEqual(['e|3--|', 'B|---|']);
	});

	it('removes the last measure', () => {
		const result = deleteMeasures(parsed(rows), 2, 2);
		expect(result.ok && apply(rows, result.edits)).toEqual(['e|1--|2--|', 'B|---|---|']);
	});

	it('refuses to remove every measure', () => {
		expect(deleteMeasures(parsed(rows), 0, 2).ok).toBe(false);
	});
});

describe('relabel', () => {
	const BLANK = '|---------------|';
	const standard = ['e', 'B', 'G', 'D', 'A', 'E'].map((l) => l + BLANK);

	it('changes only the labels that differ', () => {
		const out = apply(standard, relabel(parsed(standard), ['D', 'A', 'D', 'G', 'B', 'e']));
		expect(out[0]).toBe(`e${BLANK}`);
		expect(out[5]).toBe(`D${BLANK}`);
	});

	it('preserves cell content', () => {
		const rows = ['e|5--------------|', ...standard.slice(1)];
		const out = apply(rows, relabel(parsed(rows), ['D', 'A', 'D', 'G', 'B', 'e']));
		expect(out[0]).toBe('e|5--------------|');
	});

	it('pads all labels to the new maximum width', () => {
		const rows = ['e|---|', 'E|---|'];
		expect(apply(rows, relabel(parsed(rows), ['C#', 'e']))).toEqual(['e |---|', 'C#|---|']);
	});

	it('narrows padding when the new labels are shorter', () => {
		const rows = ['e |---|', 'C#|---|'];
		expect(apply(rows, relabel(parsed(rows), ['E', 'e']))).toEqual(['e|---|', 'E|---|']);
	});
});

describe('restring', () => {
	const BLANK = '|------|';
	const guitar = ['e', 'B', 'G', 'D', 'A', 'E'].map((l) => l + BLANK);
	const restrung = (rows: string[], labels: string[]): string[] => {
		const result = restring(parsed(rows), labels);
		if (!result.ok) throw new Error(result.problem);
		const text = rows.join('\n');
		const { from, to, insert } = result.edit;
		return (text.slice(0, from) + insert + text.slice(to)).split('\n');
	};

	it('drops the high strings going to bass, keeping notes on the low ones', () => {
		const rows = [...guitar.slice(0, 5), 'E|3--5--|'];
		expect(restrung(rows, ['E', 'A', 'D', 'G'])).toEqual(['G|------|', 'D|------|', 'A|------|', 'E|3--5--|']);
	});

	it('adds blank high strings going to guitar, matching the bar layout', () => {
		const rows = ['G|---|------|', 'D|---|------|', 'A|---|------|', 'E|3--|------|'];
		expect(restrung(rows, ['E', 'A', 'D', 'G', 'B', 'e'])).toEqual([
			'e|---|------|',
			'B|---|------|',
			'G|---|------|',
			'D|---|------|',
			'A|---|------|',
			'E|3--|------|',
		]);
	});

	it('refuses to drop a string with notes', () => {
		const rows = ['e|-7----|', ...guitar.slice(1)];
		const result = restring(parsed(rows), ['E', 'A', 'D', 'G']);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problem).toMatch(/e string/);
	});

	it('pads labels to the widest new label', () => {
		expect(restrung(['G|---|', 'D|---|'], ['C#', 'e', 'B'])).toEqual(['B |---|', 'e |---|', 'C#|---|']);
	});
});

describe('generateStaff', () => {
	it('lists rows high to low', () => {
		expect(generateStaff(['E', 'e'], 2, 1)).toEqual(['e|---|---|', 'E|---|---|']);
	});

	it('pads labels so bars line up', () => {
		expect(generateStaff(['Eb', 'e'], 1, 1)).toEqual(['e |---|', 'Eb|---|']);
	});

	it('matches the Neovim default length of 106 characters', () => {
		const lines = generateStaff(['E', 'A', 'D', 'G', 'B', 'e'], 8, 4);
		expect(lines).toHaveLength(6);
		for (const line of lines) expect(line).toHaveLength(106);
	});

	it('produces a staff that parses', () => {
		expect(parseStaff(generateStaff(['E', 'A'], 3, 2), 0).ok).toBe(true);
	});
});

describe('staffLabelsLowToHigh', () => {
	it('reverses the top-to-bottom labels', () => {
		expect(staffLabelsLowToHigh(parsed(['e |---|', 'Eb|---|']))).toEqual(['Eb', 'e']);
	});
});

describe('parseBeatCount', () => {
	it.each([
		['4', 4],
		[' 16 ', 16],
		['128', 128],
		['0', null],
		['2.5', null],
		['abc', null],
		['', null],
		['-3', null],
		['129', null],
	])('%j → %s', (text, expected) => {
		expect(parseBeatCount(text)).toBe(expected);
	});
});

describe('repeats', () => {
	const PLAIN = ['e|---|---|---|', 'B|---|---|---|'];
	const REPEATED = ['e|---|:---:|---|', 'B|---|:---:|---|'];
	// Edits from one call share the original columns, so apply each row's right to left.
	const applyAll = (rows: string[], edits: LineEdit[]): string[] =>
		apply(rows, [...edits].sort((a, b) => a.row - b.row || b.from - a.from));
	const toggled = (rows: string[], from: number, to: number): string[] =>
		applyAll(rows, toggleRepeat(parsed(rows), from, to));
	const restrungText = (rows: string[], labels: string[]): string[] => {
		const result = restring(parsed(rows), labels);
		if (!result.ok) throw new Error(result.problem);
		const text = rows.join('\n');
		return (text.slice(0, result.edit.from) + result.edit.insert + text.slice(result.edit.to)).split('\n');
	};

	it('reads repeat bars without changing measure widths', () => {
		const staff = parsed(['e|:---|---:|:---:|', 'B|:---|---:|:---:|']);
		expect(staff.measures).toEqual([
			{ start: 3, beats: 1, repeatStart: true, repeatEnd: false },
			{ start: 7, beats: 1, repeatStart: false, repeatEnd: true },
			{ start: 13, beats: 1, repeatStart: true, repeatEnd: true },
		]);
	});

	it('maps columns to cells inside repeat bars', () => {
		const staff = parsed(REPEATED);
		expect(posToCol(staff, { measure: 1, beat: 0 })).toBe(7);
		expect(colToPos(staff, 6)).toEqual({ measure: 1, beat: 0 });
	});

	it("rejects repeat marks that don't line up", () => {
		const result = parseStaff(['e|---|:---|', 'B|---|---|'], 0);
		expect(result.ok).toBe(false);
	});

	it('rejects a measure with only colons in it', () => {
		expect(parseStaff(['e|:|', 'B|:|'], 0).ok).toBe(false);
	});

	it('adds a repeat around one measure', () => {
		expect(toggled(PLAIN, 1, 1)).toEqual(REPEATED);
	});

	it('adds a repeat around a range, including the staff ends', () => {
		expect(toggled(PLAIN, 0, 2)).toEqual(['e|:---|---|---:|', 'B|:---|---|---:|']);
	});

	it('removes a repeat that is already there', () => {
		expect(toggled(REPEATED, 1, 1)).toEqual(PLAIN);
	});

	it('completes a half-written repeat instead of removing it', () => {
		expect(toggled(['e|---|:---|---|', 'B|---|:---|---|'], 1, 1)).toEqual(REPEATED);
	});

	it('replaces a wider repeat when repeating part of it', () => {
		const wide = toggled(PLAIN, 0, 1);
		expect(wide[0]).toBe('e|:---|---:|---|');
		const narrow = toggled(wide, 0, 0);
		expect(narrow[0]).toBe('e|:---:|---|---|');
		expect(toggled(narrow, 0, 0)).toEqual(PLAIN);
	});

	it('replaces a repeat that the new one overlaps', () => {
		expect(toggled(['e|:---|---:|---|', 'B|:---|---:|---|'], 1, 2)[0]).toBe('e|---|:---|---:|');
	});

	it('replaces every repeat inside the new one', () => {
		expect(toggled(['e|:---:|---|:---:|', 'B|:---:|---|:---:|'], 0, 2)[0]).toBe('e|:---|---|---:|');
	});

	it('leaves repeats it does not touch', () => {
		expect(toggled(['e|:---:|---|---|', 'B|:---:|---|---|'], 2, 2)[0]).toBe('e|:---:|---|:---:|');
	});

	it('pairs a close with no open back to the start', () => {
		expect(repeatSpans(parsed(['e|---|---:|---|', 'B|---|---:|---|']))).toEqual([{ from: 0, to: 1 }]);
	});

	it('keeps repeat bars when changing beats', () => {
		const rows = ['e|-1-|:-2-:|-3-|', 'B|---|:---:|---|'];
		expect(applyAll(rows, setStaffBeats(parsed(rows), 2))).toEqual([
			'e|-1----|:-2----:|-3----|',
			'B|------|:------:|------|',
		]);
	});

	it('pastes after the closing repeat bar', () => {
		const rows = ['e|:-1-:|:-2-:|', 'B|:---:|:---:|'];
		const result = pasteMeasures(parsed(rows), 0, ['-9-', '---']);
		expect(result.ok && applyAll(rows, result.edits)).toEqual(['e|:-1-:|-9-|:-2-:|', 'B|:---:|---|:---:|']);
	});

	it('keeps neighbouring repeats when deleting', () => {
		const rows = ['e|-1-:|-2-|:-3-|', 'B|---:|---|:---|'];
		const result = deleteMeasures(parsed(rows), 1, 1);
		expect(result.ok && applyAll(rows, result.edits)).toEqual(['e|-1-:|:-3-|', 'B|---:|:---|']);
	});

	it("drops a deleted measure's own repeat marks", () => {
		const rows = ['e|-1-|:-2-:|-3-|', 'B|---|:---:|---|'];
		const result = deleteMeasures(parsed(rows), 1, 1);
		expect(result.ok && applyAll(rows, result.edits)).toEqual(['e|-1-|-3-|', 'B|---|---|']);
	});

	it('deletes the first measure, keeping the next repeat', () => {
		const rows = ['e|-1-|:-2-|', 'B|---|:---|'];
		const result = deleteMeasures(parsed(rows), 0, 0);
		expect(result.ok && applyAll(rows, result.edits)).toEqual(['e|:-2-|', 'B|:---|']);
	});

	it("doesn't count repeat marks as notes when removing strings", () => {
		const rows = ['e|:---:|', 'B|:---:|', 'G|:-5-:|'];
		expect(restrungText(rows, ['G', 'B'])).toEqual(['B|:---:|', 'G|:-5-:|']);
	});

	it('copies repeat marks onto added strings', () => {
		const rows = ['B|:-1-:|', 'G|:---:|'];
		expect(restrungText(rows, ['G', 'B', 'e'])).toEqual(['e|:---:|', 'B|:-1-:|', 'G|:---:|']);
	});
});

describe('toggleTechnique', () => {
	const pos = { measure: 0, beat: 0 };
	const rows = (row: string): string[] => [row, 'B|------|'];
	const toggled = (row: string, technique: Technique, at = pos): string | { problem: string } => {
		const result = toggleTechnique(parsed(rows(row)), 0, at, technique);
		return result.ok ? (apply(rows(row), [result.edit])[0] as string) : { problem: result.problem };
	};

	it.each<[Technique, string]>([
		['/', 'e|5/-7--|'],
		['\\', 'e|5\\-7--|'],
		['b', 'e|5b-7--|'],
	])('marks a single-digit fret with %s, leaving room for the target', (technique, expected) => {
		expect(toggled('e|5--7--|', technique)).toBe(expected);
	});

	it('marks a double-digit fret in the same cell', () => {
		expect(toggled('e|13-15-|', 'b')).toBe('e|13b15-|');
	});

	it('removes the mark and its target when pressed again', () => {
		expect(toggled('e|7b9---|', 'b')).toBe('e|7-----|');
		expect(toggled('e|13b---|', 'b')).toBe('e|13----|');
	});

	it('switches to a different mark, keeping the target', () => {
		expect(toggled('e|5/7---|', '\\')).toBe('e|5\\7---|');
		expect(toggled('e|13b---|', '/')).toBe('e|13/---|');
	});

	it('targets the given beat', () => {
		expect(toggled('e|5--7--|', '/', { measure: 0, beat: 1 })).toBe('e|5--7/-|');
	});

	it.each([
		['e|5--7--|', 'e|5h-7--|'],
		['e|7--5--|', 'e|7p-5--|'],
		['e|5-----|', 'e|5h----|'],
		['e|12-14-|', 'e|12h14-|'],
		['e|12-10-|', 'e|12p10-|'],
	])('o marks %s as a hammer-on or pull-off by the next fret', (row, expected) => {
		expect(toggled(row, 'o')).toBe(expected);
	});

	it('o removes a hammer-on or pull-off and its target', () => {
		expect(toggled('e|5h7---|', 'o')).toBe('e|5-----|');
		expect(toggled('e|12p---|', 'o')).toBe('e|12----|');
	});

	it('o switches from a slide by its target, and back', () => {
		expect(toggled('e|7/5---|', 'o')).toBe('e|7p5---|');
		expect(toggled('e|5/7---|', 'o')).toBe('e|5h7---|');
		expect(toggled('e|7p5---|', '\\')).toBe('e|7\\5---|');
	});

	it('needs a fret on the cell', () => {
		expect(toggled('e|------|', '/')).toMatchObject({ problem: 'Write a fret first, then add a technique to it.' });
		expect(toggled('e|x-----|', 'b')).toMatchObject({ problem: 'Write a fret first, then add a technique to it.' });
	});
});
