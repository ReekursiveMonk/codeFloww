data = [2, 1, 5, 3]
n = len(data)
tree = [0] * (2 * n)
for i in range(n):
    tree[n + i] = data[i]
for i in range(n - 1, 0, -1):
    tree[i] = tree[2 * i] + tree[2 * i + 1]

def range_sum(left, right):
    total = 0
    left += n
    right += n
    while left < right:
        if left % 2 == 1:
            total += tree[left]
            left += 1
        if right % 2 == 1:
            right -= 1
            total += tree[right]
        left //= 2
        right //= 2
    return total

print(range_sum(1, 3))
