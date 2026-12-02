import type { LanguageId } from './languages';
import { recordedTrace } from './traces';

/**
 * The landing page's bubble sort, written four ways. The Python version is the
 * recorded example itself, so it is exactly what the workspace runs. The other
 * three are equivalent programs, checked by compiling and running them outside
 * CodeFlow (each prints 1 2 5 6 9). CodeFlow cannot run them yet, and the page
 * says so wherever they appear.
 */
export interface LanguageSample {
  id: LanguageId;
  name: string;
  file: string;
  /** True only for a language CodeFlow can execute and record today. */
  runs: boolean;
  code: string;
  /** What the program prints. */
  prints: string;
  /** Matching lines across languages (1-based): the loops, the comparison and the swap. */
  lines: { outer: number; inner: number; compare: number; swap: number[] };
  /** What a reader moving from Python should notice. */
  notes: string[];
}

export const LANGUAGE_SAMPLES: LanguageSample[] = [
  {
    id: 'python', name: "Python", file: "bubble_sort.py", runs: true,
    code: recordedTrace('bubble-sort').source.trimEnd(),
    prints: "[1, 2, 5, 6, 9]",
    lines: { outer: 4, inner: 5, compare: 6, swap: [7] },
    notes: ["range(n - 1, 0, -1) counts end down from 4 to 1, so each pass stops one place sooner.", "a, b = b, a swaps two values in one line, with no temporary variable.", "Indentation alone marks what belongs inside each loop and the if."],
  },
  {
    id: 'javascript', name: "JavaScript", file: "bubbleSort.js", runs: false,
    code: "const numbers = [5, 2, 9, 1, 6];\nconst n = numbers.length;\n\nfor (let end = n - 1; end > 0; end--) {\n  for (let i = 0; i < end; i++) {\n    if (numbers[i] > numbers[i + 1]) {\n      [numbers[i], numbers[i + 1]] = [numbers[i + 1], numbers[i]];\n    }\n  }\n}\n\nconsole.log(numbers);",
    prints: "[ 1, 2, 5, 6, 9 ]",
    lines: { outer: 4, inner: 5, compare: 6, swap: [7] },
    notes: ["for (let end = n - 1; end > 0; end--) spells out the start, the test and the step.", "Curly braces, not indentation, mark each block.", "[a, b] = [b, a] swaps in one line, much like Python."],
  },
  {
    id: 'java', name: "Java", file: "BubbleSort.java", runs: false,
    code: "import java.util.Arrays;\n\npublic class BubbleSort {\n    public static void main(String[] args) {\n        int[] numbers = {5, 2, 9, 1, 6};\n        int n = numbers.length;\n\n        for (int end = n - 1; end > 0; end--) {\n            for (int i = 0; i < end; i++) {\n                if (numbers[i] > numbers[i + 1]) {\n                    int temp = numbers[i];\n                    numbers[i] = numbers[i + 1];\n                    numbers[i + 1] = temp;\n                }\n            }\n        }\n\n        System.out.println(Arrays.toString(numbers));\n    }\n}",
    prints: "[1, 2, 5, 6, 9]",
    lines: { outer: 8, inner: 9, compare: 10, swap: [11, 12, 13] },
    notes: ["Every variable has a declared type: int[] numbers, int n.", "The swap needs a temporary variable to hold one value while the other moves.", "The program lives inside a class and its main method."],
  },
  {
    id: 'cpp', name: "C++", file: "bubble_sort.cpp", runs: false,
    code: "#include <iostream>\n#include <utility>\n#include <vector>\n\nint main() {\n    std::vector<int> numbers = {5, 2, 9, 1, 6};\n    int n = numbers.size();\n\n    for (int end = n - 1; end > 0; end--) {\n        for (int i = 0; i < end; i++) {\n            if (numbers[i] > numbers[i + 1]) {\n                std::swap(numbers[i], numbers[i + 1]);\n            }\n        }\n    }\n\n    for (int value : numbers) std::cout << value << ' ';\n    std::cout << '\\n';\n}",
    prints: "1 2 5 6 9",
    lines: { outer: 9, inner: 10, compare: 11, swap: [12] },
    notes: ["std::vector<int> is a growable list of whole numbers.", "std::swap exchanges the two values in one call.", "There is no built-in way to print a list, so a final loop prints each value."],
  },
];
