class Node {
  constructor(key) {
    this.key = key;
    this.left = null;
    this.right = null;
  }
}

function insert(node, key) {
  if (node === null) {
    return new Node(key);
  }
  if (key < node.key) {
    node.left = insert(node.left, key);
  } else {
    node.right = insert(node.right, key);
  }
  return node;
}

let root = null;
for (const key of [8, 3, 10, 1, 6]) {
  root = insert(root, key);
}
console.log(root.left.right.key);
