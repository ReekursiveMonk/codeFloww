data = [170, 45, 75, 90, 2, 24]
place = 1
while max(data) // place > 0:
    buckets = [[] for _ in range(10)]
    for value in data:
        buckets[(value // place) % 10].append(value)
    i = 0
    for bucket in buckets:
        for value in bucket:
            data[i] = value
            i += 1
    place *= 10
print(data)
