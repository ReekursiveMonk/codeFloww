#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {12, 11, 13, 5, 6};
    for (int i = 1; i < (int)a.size(); i++) {
        int current = a[i];
        int j = i - 1;
        while (j >= 0 && a[j] > current) {
            a[j + 1] = a[j];
            j = j - 1;
        }
        a[j + 1] = current;
    }
    for (int x : a) {
        std::cout << x << " ";
    }
    std::cout << std::endl;
    return 0;
}
