dims = [10, 30, 5, 60]
n = len(dims) - 1
cost = [[0] * n for _ in range(n)]
for length in range(2, n + 1):
    for i in range(n - length + 1):
        j = i + length - 1
        cost[i][j] = 10 ** 9
        for k in range(i, j):
            option = cost[i][k] + cost[k + 1][j] + dims[i] * dims[k + 1] * dims[j + 1]
            if option < cost[i][j]:
                cost[i][j] = option
print(cost[0][n - 1])
