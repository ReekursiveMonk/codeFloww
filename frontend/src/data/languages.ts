export type LanguageId = 'python' | 'javascript' | 'java' | 'c' | 'cpp';

export const LANGUAGES: { id: LanguageId; name: string; starter: string }[] = [
  { id: 'python', name: 'Python', starter: '' },
  { id: 'javascript', name: 'JavaScript', starter: 'let total = 0;\nfor (const number of [4, 8, 15]) {\n  total += number;\n}\nconsole.log(total);\n' },
  { id: 'java', name: 'Java', starter: 'public class Main {\n  public static void main(String[] args) {\n    int[] numbers = {4, 8, 15};\n    int total = 0;\n    for (int n : numbers) {\n      total += n;\n    }\n    System.out.println(total);\n  }\n}\n' },
  { id: 'c', name: 'C', starter: '#include <stdio.h>\n\nint main(void) {\n  int numbers[] = {4, 8, 15};\n  int total = 0;\n  for (int i = 0; i < 3; i++) {\n    total += numbers[i];\n  }\n  printf("%d\\n", total);\n  return 0;\n}\n' },
  { id: 'cpp', name: 'C++', starter: '#include <iostream>\n#include <vector>\n\nint main() {\n  std::vector<int> numbers = {4, 8, 15};\n  int total = 0;\n  for (int n : numbers) {\n    total += n;\n  }\n  std::cout << total << std::endl;\n  return 0;\n}\n' },
];
