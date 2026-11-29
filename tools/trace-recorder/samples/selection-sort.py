numbers = [29, 10, 14, 37, 13]

for start in range(len(numbers) - 1):
    smallest = start
    for i in range(start + 1, len(numbers)):
        if numbers[i] < numbers[smallest]:
            smallest = i
    numbers[start], numbers[smallest] = numbers[smallest], numbers[start]

print(numbers)
