const graph = {
  A: ['B', 'C'],
  B: ['A', 'D', 'E'],
  C: ['A', 'F'],
  D: ['B'],
  E: ['B', 'F'],
  F: ['C', 'E'],
};
const visited = ['A'];
const queue = ['A'];
while (queue.length > 0) {
  const node = queue.shift();
  for (const next of graph[node]) {
    if (!visited.includes(next)) {
      visited.push(next);
      queue.push(next);
    }
  }
}
console.log(visited.join(' '));
