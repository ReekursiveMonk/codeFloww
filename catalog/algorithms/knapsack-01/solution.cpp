#include <iostream>
#include <vector>
#include <algorithm>

int main() {
    std::vector<int> weights = {1, 3, 4};
    std::vector<int> values = {15, 20, 30};
    int capacity = 4;
    std::vector<std::vector<int>> table(weights.size() + 1, std::vector<int>(capacity + 1, 0));
    for (int i = 1; i <= (int)weights.size(); i++) {
        for (int w = 0; w <= capacity; w++) {
            table[i][w] = table[i - 1][w];
            if (weights[i - 1] <= w) {
                table[i][w] = std::max(table[i][w], table[i - 1][w - weights[i - 1]] + values[i - 1]);
            }
        }
    }
    std::cout << table[weights.size()][capacity] << std::endl;
    return 0;
}
