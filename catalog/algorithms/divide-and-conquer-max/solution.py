def largest(values, low, high):
    if low == high:
        return values[low]
    mid = (low + high) // 2
    left = largest(values, low, mid)
    right = largest(values, mid + 1, high)
    return left if left > right else right

print(largest([3, 9, 2, 7], 0, 3))
