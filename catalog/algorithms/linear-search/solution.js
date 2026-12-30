const numbers = [8, 3, 9, 4, 7];
const target = 4;
let found = -1;
for (let i = 0; i < numbers.length; i++) {
  if (numbers[i] === target) {
    found = i;
    break;
  }
}
console.log(found);
