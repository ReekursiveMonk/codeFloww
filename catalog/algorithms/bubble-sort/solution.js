const nums = [5, 1, 4, 2, 8];
for (let i = 0; i < nums.length - 1; i++) {
  for (let j = 0; j < nums.length - 1 - i; j++) {
    if (nums[j] > nums[j + 1]) {
      const t = nums[j];
      nums[j] = nums[j + 1];
      nums[j + 1] = t;
    }
  }
}
console.log(nums.join(' '));
