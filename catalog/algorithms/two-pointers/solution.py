nums = [1, 3, 4, 6, 8, 11]
target = 10
left, right = 0, len(nums) - 1
pair = None
while left < right:
    total = nums[left] + nums[right]
    if total == target:
        pair = (nums[left], nums[right])
        break
    if total < target:
        left += 1
    else:
        right -= 1
print(pair)
