weights = [1, 3, 4]
values = [15, 20, 30]
capacity = 4
table = [[0] * (capacity + 1) for _ in range(len(weights) + 1)]
for i in range(1, len(weights) + 1):
    for w in range(capacity + 1):
        table[i][w] = table[i - 1][w]
        if weights[i - 1] <= w:
            table[i][w] = max(table[i][w], table[i - 1][w - weights[i - 1]] + values[i - 1])
print(table[len(weights)][capacity])
