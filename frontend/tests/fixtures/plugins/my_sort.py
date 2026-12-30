data = [7, 2, 9, 4]
n = len(data)
for a in range(n):
    for b in range(a + 1, n):
        if data[b] < data[a]:
            data[a], data[b] = data[b], data[a]
print(data)
