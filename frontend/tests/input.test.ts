import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findListLiteral, inputKind, parseList, presetValues, SORT_PRESETS, withList } from '../src/core/input';

test('finds the starting list in each language and replaces only its values', () => {
  const cases: [string, string, string][] = [
    ['python', 'nums = [5, 1, 4]\nprint(nums)\n', 'nums = [9, 8]\nprint(nums)\n'],
    ['javascript', 'const nums = [5, 1, 4];\n', 'const nums = [9, 8];\n'],
    ['java', '        int[] nums = {5, 1, 4};\n', '        int[] nums = {9, 8};\n'],
    ['cpp', '    std::vector<int> nums = {5, 1, 4};\n', '    std::vector<int> nums = {9, 8};\n'],
  ];
  for (const [language, code, expected] of cases) {
    const found = findListLiteral(code, language)!;
    assert.equal(found.name, 'nums', language);
    assert.deepEqual(found.values, [5, 1, 4]);
    assert.equal(withList(code, found, [9, 8]), expected);
  }
  assert.equal(findListLiteral('x = 3\n', 'python'), null);
  assert.equal(findListLiteral("names = ['a', 'b']\n", 'python'), null);
});

test('typed input is validated before anything runs', () => {
  assert.deepEqual(parseList('10, 5, 20', 'sort'), { values: [10, 5, 20] });
  assert.deepEqual(parseList('[3 1 2]', 'sort'), { values: [3, 1, 2] });
  assert.ok('error' in parseList('1', 'sort'));
  assert.ok('error' in parseList('1, two, 3', 'sort'));
  assert.ok('error' in parseList('1.5, 2', 'sort'));
  assert.ok('error' in parseList(Array(13).fill(1).join(','), 'sort'));
  assert.ok('error' in parseList('5000, 1', 'sort'));
  assert.ok('error' in parseList('3, 1, 2', 'sorted-list'), 'binary search needs ascending input');
  assert.deepEqual(parseList('1, 2, 2, 9', 'sorted-list'), { values: [1, 2, 2, 9] });
});

test('presets are what their names say', () => {
  let seed = 0.37;
  const random = () => (seed = (seed * 9301 + 0.49297) % 1);
  for (const preset of SORT_PRESETS) {
    const v = presetValues(preset, 6, random);
    const asc = v.every((x, i) => i === 0 || x >= v[i - 1]);
    if (preset === 'Already sorted') assert.ok(asc);
    if (preset === 'Reverse sorted') assert.ok(v.every((x, i) => i === 0 || x <= v[i - 1]));
    if (preset === 'All equal') assert.equal(new Set(v).size, 1);
    if (preset === 'Nearly sorted') {
      assert.ok(!asc);
      assert.equal(v.filter((x, i) => i > 0 && x < v[i - 1]).length, 1);
    }
    assert.ok('values' in parseList(v.join(','), 'sort'), preset);
  }
});

test('presets appear only where they make sense', () => {
  assert.equal(inputKind('bubble-sort', 'Sorting', false), 'sort');
  assert.equal(inputKind(null, null, true), 'sort');
  assert.equal(inputKind('binary-search', 'Searching', false), 'sorted-list');
  assert.equal(inputKind('linear-search', 'Searching', false), 'list');
  assert.equal(inputKind('bfs', 'Graphs', false), null);
  assert.equal(inputKind('factorial', 'Recursion & Backtracking', false), null);
  assert.equal(inputKind(null, null, false), null);
});
