class Node:
    def __init__(self, value, left=None, right=None):
        self.value = value
        self.left = left
        self.right = right

def inorder(node, out):
    if node is None:
        return
    inorder(node.left, out)
    out.append(node.value)
    inorder(node.right, out)

root = Node(4, Node(2, Node(1), Node(3)), Node(6))
result = []
inorder(root, result)
print(result)
