#include <iostream>
#include <vector>

int main() {
    std::vector<int> a = {4, 3, 1, 2};
    for (int i = 1; i < (int)a.size(); i++) {
        int key = a[i];
        int j = i - 1;
        while (j >= 0 && a[j] > key) {
            a[j + 1] = a[j];
            j = j - 1;
        }
        a[j + 1] = key;
    }
    std::cout << a[0] << a[3] << std::endl;
    return 0;
}
