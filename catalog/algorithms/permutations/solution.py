items = [1, 2, 3]
result = []

def permute(start):
    if start == len(items):
        result.append(items[:])
        return
    for i in range(start, len(items)):
        items[start], items[i] = items[i], items[start]
        permute(start + 1)
        items[start], items[i] = items[i], items[start]

permute(0)
print(len(result), result[1])
