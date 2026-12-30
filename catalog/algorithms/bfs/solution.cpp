#include <iostream>
#include <vector>

int main() {
    std::vector<std::vector<int>> graph = {{1, 2}, {0, 3}, {0, 3}, {1, 2}};
    std::vector<bool> seen(4, false);
    std::vector<int> queue = {0};
    seen[0] = true;
    for (int head = 0; head < (int)queue.size(); head++) {
        int node = queue[head];
        for (int next : graph[node]) {
            if (!seen[next]) {
                seen[next] = true;
                queue.push_back(next);
            }
        }
    }
    for (int n : queue) {
        std::cout << n << " ";
    }
    std::cout << std::endl;
    return 0;
}
