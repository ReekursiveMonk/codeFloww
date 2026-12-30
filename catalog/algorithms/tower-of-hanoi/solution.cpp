#include <iostream>

void hanoi(int n, char source, char target, char spare) {
    if (n == 0) {
        return;
    }
    hanoi(n - 1, source, spare, target);
    std::cout << source << " -> " << target << std::endl;
    hanoi(n - 1, spare, target, source);
}

int main() {
    hanoi(2, 'A', 'C', 'B');
    return 0;
}
