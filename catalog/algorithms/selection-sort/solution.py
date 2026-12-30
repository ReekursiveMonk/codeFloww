nums = [29, 10, 14, 37, 13]
for start in range(len(nums) - 1):
    smallest = start
    for i in range(start + 1, len(nums)):
        if nums[i] < nums[smallest]:
            smallest = i
    nums[start], nums[smallest] = nums[smallest], nums[start]
print(nums)
