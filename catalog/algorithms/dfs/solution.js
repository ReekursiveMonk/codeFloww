function dfs(graph, node, visited) {
  visited.push(node);
  for (const next of graph[node]) {
    if (!visited.includes(next)) {
      dfs(graph, next, visited);
    }
  }
}

const graph = [[1, 2], [3], [3, 4], [], []];
const order = [];
dfs(graph, 0, order);
console.log(order.join(' '));
