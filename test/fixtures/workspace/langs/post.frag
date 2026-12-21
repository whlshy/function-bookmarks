#version 450

layout(std140, binding = 0) uniform CameraUBO {
    mat4 view;
    mat4 proj;
};

struct Material {
    vec3 albedo;
    float roughness;
};

vec3 tonemap(vec3 color) {
    return color / (color + vec3(1.0));
}

void main() {
    vec3 c = tonemap(vec3(0.5));
}
