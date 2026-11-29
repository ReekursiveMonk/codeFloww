export type LanguageId = 'python' | 'javascript' | 'java' | 'cpp';

export const LANGUAGES: { id: LanguageId; name: string; starter: string }[] = [
  { id: 'python', name: 'Python', starter: '' },
  { id: 'javascript', name: 'JavaScript', starter: 'let total = 0;\nfor (const number of [4, 8, 15]) {\n  total += number;\n}\nconsole.log(total);\n' },
  { id: 'java', name: 'Java', starter: 'public class Main {\n  public static void main(String[] args) {\n    int total = 0;\n    System.out.println(total);\n  }\n}\n' },
  { id: 'cpp', name: 'C++', starter: '#include <iostream>\n\nint main() {\n  int total = 0;\n  std::cout << total;\n}\n' },
];
