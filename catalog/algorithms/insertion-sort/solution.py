nums = [12, 11, 13, 5, 6]
for i in range(1, len(nums)):
    current = nums[i]
    j = i - 1
    while j >= 0 and nums[j] > current:
        nums[j + 1] = nums[j]
        j -= 1
    nums[j + 1] = current
print(nums)
