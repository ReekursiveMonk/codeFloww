const a = [12, 11, 13, 5, 6];
for (let i = 1; i < a.length; i++) {
  const current = a[i];
  let j = i - 1;
  while (j >= 0 && a[j] > current) {
    a[j + 1] = a[j];
    j--;
  }
  a[j + 1] = current;
}
console.log(a.join(' '));
