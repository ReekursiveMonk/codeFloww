const nums = [2, 1, 5, 1, 3, 2];
const k = 3;
let window = nums[0] + nums[1] + nums[2];
let best = window;
for (let i = k; i < nums.length; i++) {
  window += nums[i] - nums[i - k];
  if (window > best) {
    best = window;
  }
}
console.log(best);
