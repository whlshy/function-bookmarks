Shader "Custom/UnlitTint"
{
    Properties
    {
        _Color ("Color", Color) = (1,1,1,1)
    }
    SubShader
    {
        Pass
        {
            CGPROGRAM
            struct v2f {
                float4 pos : SV_POSITION;
            };

            v2f vert(float4 v : POSITION) {
                v2f o;
                o.pos = v;
                return o;
            }

            fixed4 frag(v2f i) : SV_Target {
                return fixed4(1, 1, 1, 1);
            }
            ENDCG
        }
    }
}
