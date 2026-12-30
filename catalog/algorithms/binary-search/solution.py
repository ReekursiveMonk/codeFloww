numbers = [2, 5, 8, 12, 16, 23, 38, 56]
target = 23
low = 0
high = len(numbers) - 1
found = -1
while low <= high:
    mid = (low + high) // 2
    if numbers[mid] == target:
        found = mid
        break
    if numbers[mid] < target:
        low = mid + 1
    else:
        high = mid - 1
print(found)
