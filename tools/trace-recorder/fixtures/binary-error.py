numbers = [1, 3, 5, 7, 9]
target = "five"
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
