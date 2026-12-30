#include <iostream>

struct Node {
    int key;
    Node* left;
    Node* right;
};

Node* insert(Node* node, int key) {
    if (node == nullptr) {
        return new Node{key, nullptr, nullptr};
    }
    if (key < node->key) {
        node->left = insert(node->left, key);
    } else {
        node->right = insert(node->right, key);
    }
    return node;
}

int main() {
    Node* root = nullptr;
    int keys[] = {8, 3, 10, 1, 6};
    for (int k : keys) {
        root = insert(root, k);
    }
    std::cout << root->left->right->key << std::endl;
    return 0;
}
