data = [0.42, 0.32, 0.73, 0.12, 0.94, 0.25]
buckets = [[] for _ in range(4)]
for value in data:
    buckets[int(value * 4)].append(value)
i = 0
for bucket in buckets:
    bucket.sort()
    for value in bucket:
        data[i] = value
        i += 1
print(data)
