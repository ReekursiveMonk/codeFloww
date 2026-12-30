size = 7
table = [0] * size
table[1] = 1
for i in range(2, size):
    table[i] = table[i - 1] + table[i - 2]
print(table)
