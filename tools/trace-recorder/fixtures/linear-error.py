numbers = ["ant", 7, "cat"]
target = "cat"
found_at = -1

for i in range(len(numbers)):
    if numbers[i].lower() == target:
        found_at = i
        break
