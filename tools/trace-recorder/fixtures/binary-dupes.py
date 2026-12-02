numbers = [2, 4, 4, 4, 9]
target = 4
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
