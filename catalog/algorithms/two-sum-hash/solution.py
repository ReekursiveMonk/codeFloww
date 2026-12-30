nums = [2, 7, 11, 15]
target = 18
seen = {}
answer = None
for i, value in enumerate(nums):
    if target - value in seen:
        answer = (seen[target - value], i)
        break
    seen[value] = i
print(answer)
