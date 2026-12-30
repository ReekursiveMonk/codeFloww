def sift_down(a, start, end):
    root = start
    while 2 * root + 1 < end:
        child = 2 * root + 1
        if child + 1 < end and a[child] < a[child + 1]:
            child += 1
        if a[root] < a[child]:
            a[root], a[child] = a[child], a[root]
            root = child
        else:
            return

data = [4, 10, 3, 5, 1]
n = len(data)
for start in range(n // 2 - 1, -1, -1):
    sift_down(data, start, n)
for end in range(n - 1, 0, -1):
    data[0], data[end] = data[end], data[0]
    sift_down(data, 0, end)
print(data)
