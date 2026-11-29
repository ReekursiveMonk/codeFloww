numbers = [3, 8, 12, 17, 23, 31, 44, 52, 68]
target = 44
low = 0
high = len(numbers) - 1
found_at = -1

while low <= high:
    mid = (low + high) // 2
    if numbers[mid] == target:
        found_at = mid
        break
    elif numbers[mid] < target:
        low = mid + 1
    else:
        high = mid - 1

print("Found at index", found_at)
