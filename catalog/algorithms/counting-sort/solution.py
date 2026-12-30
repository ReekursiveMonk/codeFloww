data = [4, 2, 2, 8, 3, 3, 1]
counts = [0] * (max(data) + 1)
for value in data:
    counts[value] += 1
i = 0
for value in range(len(counts)):
    for _ in range(counts[value]):
        data[i] = value
        i += 1
print(data)
