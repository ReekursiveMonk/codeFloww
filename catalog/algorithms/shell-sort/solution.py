data = [23, 12, 1, 8, 34, 54, 2]
gap = len(data) // 2
while gap > 0:
    for i in range(gap, len(data)):
        current = data[i]
        j = i
        while j >= gap and data[j - gap] > current:
            data[j] = data[j - gap]
            j -= gap
        data[j] = current
    gap //= 2
print(data)
