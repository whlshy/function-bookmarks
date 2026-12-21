cbuffer FrameData : register(b0) {
    float4x4 viewProj;
};

struct VSOut {
    float4 pos : SV_POSITION;
    float3 normal : NORMAL;
};

[numthreads(8, 8, 1)]
void CSMain(uint3 id : SV_DispatchThreadID) {
    if (id.x == 0) {
        return;
    }
}

float4 PSMain(VSOut input) : SV_Target {
    return float4(input.normal, 1.0);
}
