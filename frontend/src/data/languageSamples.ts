import type { LanguageId } from './languages';
import { recordedTrace } from './traces';

/**
 * The landing page's bubble sort, written five ways. The Python version is the
 * recorded example itself, so it is exactly what the workspace runs. The other
 * four are equivalent programs that each run and record in their own sandbox,
 * once its image has been built (README, "Build the sandbox images").
 */
export interface LanguageSample {
  id: LanguageId;
  name: string;
  file: string;
  /** Ready with only the Python sandbox; the others need their own image. */
  bundled: boolean;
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
    id: 'python', name: "Python", file: "bubble_sort.py", bundled: true,
    code: recordedTrace('bubble-sort').source.trimEnd(),
    prints: "[1, 2, 5, 6, 9]",
    lines: { outer: 4, inner: 5, compare: 6, swap: [7] },
    notes: ["range(n - 1, 0, -1) counts end down from 4 to 1, so each pass stops one place sooner.", "a, b = b, a swaps two values in one line, with no temporary variable.", "Indentation alone marks what belongs inside each loop and the if."],
  },
  {
    id: 'javascript', name: "JavaScript", file: "bubbleSort.js", bundled: false,
    code: "const numbers = [5, 2, 9, 1, 6];\nconst n = numbers.length;\n\nfor (let end = n - 1; end > 0; end--) {\n  for (let i = 0; i < end; i++) {\n    if (numbers[i] > numbers[i + 1]) {\n      [numbers[i], numbers[i + 1]] = [numbers[i + 1], numbers[i]];\n    }\n  }\n}\n\nconsole.log(numbers);",
    prints: "[ 1, 2, 5, 6, 9 ]",
    lines: { outer: 4, inner: 5, compare: 6, swap: [7] },
    notes: ["for (let end = n - 1; end > 0; end--) spells out the start, the test and the step.", "Curly braces, not indentation, mark each block.", "[a, b] = [b, a] swaps in one line, much like Python."],
  },
  {
    id: 'java', name: "Java", file: "BubbleSort.java", bundled: false,
    code: "import java.util.Arrays;\n\npublic class BubbleSort {\n    public static void main(String[] args) {\n        int[] numbers = {5, 2, 9, 1, 6};\n        int n = numbers.length;\n\n        for (int end = n - 1; end > 0; end--) {\n            for (int i = 0; i < end; i++) {\n                if (numbers[i] > numbers[i + 1]) {\n                    int temp = numbers[i];\n                    numbers[i] = numbers[i + 1];\n                    numbers[i + 1] = temp;\n                }\n            }\n        }\n\n        System.out.println(Arrays.toString(numbers));\n    }\n}",
    prints: "[1, 2, 5, 6, 9]",
    lines: { outer: 8, inner: 9, compare: 10, swap: [11, 12, 13] },
    notes: ["Every variable has a declared type: int[] numbers, int n.", "The swap needs a temporary variable to hold one value while the other moves.", "The program lives inside a class and its main method."],
  },
  {
    id: 'c', name: "C", file: "bubble_sort.c", bundled: false,
    code: "#include <stdio.h>\n\nint main(void) {\n    int numbers[] = {5, 2, 9, 1, 6};\n    int n = sizeof numbers / sizeof numbers[0];\n\n    for (int end = n - 1; end > 0; end--) {\n        for (int i = 0; i < end; i++) {\n            if (numbers[i] > numbers[i + 1]) {\n                int temp = numbers[i];\n                numbers[i] = numbers[i + 1];\n                numbers[i + 1] = temp;\n            }\n        }\n    }\n\n    for (int i = 0; i < n; i++) printf(\"%d \", numbers[i]);\n    printf(\"\\n\");\n    return 0;\n}",
    prints: "1 2 5 6 9",
    lines: { outer: 7, inner: 8, compare: 9, swap: [10, 11, 12] },
    notes: ["An array does not know its own length, so the program works it out with sizeof.", "The swap needs a temporary variable, as in Java.", "printf fills the %d in the text with a whole number."],
  },
  {
    id: 'cpp', name: "C++", file: "bubble_sort.cpp", bundled: false,
    code: "#include <iostream>\n#include <utility>\n#include <vector>\n\nint main() {\n    std::vector<int> numbers = {5, 2, 9, 1, 6};\n    int n = numbers.size();\n\n    for (int end = n - 1; end > 0; end--) {\n        for (int i = 0; i < end; i++) {\n            if (numbers[i] > numbers[i + 1]) {\n                std::swap(numbers[i], numbers[i + 1]);\n            }\n        }\n    }\n\n    for (int value : numbers) std::cout << value << ' ';\n    std::cout << '\\n';\n}",
    prints: "1 2 5 6 9",
    lines: { outer: 9, inner: 10, compare: 11, swap: [12] },
    notes: ["std::vector<int> is a growable list of whole numbers.", "std::swap exchanges the two values in one call.", "There is no built-in way to print a list, so a final loop prints each value."],
  },
];
