numbers = [2, 3, 4, 10, 40, 55, 70, 90]
target = 55
bound = 1
while bound < len(numbers) and numbers[bound] < target:
    bound *= 2
low = bound // 2
high = min(bound, len(numbers) - 1)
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
