numbers = [3, 1, 3, 2, 1]

for i in range(1, len(numbers)):
    current = numbers[i]
    j = i
    while j > 0:
        if numbers[j - 1] <= current:
            break
        numbers[j] = numbers[j - 1]
        j -= 1
    numbers[j] = current

