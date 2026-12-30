numbers = [10, 20, 30, 40, 50, 60, 70]
target = 50
low, high = 0, len(numbers) - 1
found = -1
while low <= high and numbers[low] <= target <= numbers[high]:
    if numbers[high] == numbers[low]:
        pos = low
    else:
        pos = low + (target - numbers[low]) * (high - low) // (numbers[high] - numbers[low])
    if numbers[pos] == target:
        found = pos
        break
    if numbers[pos] < target:
        low = pos + 1
    else:
        high = pos - 1
print(found)
