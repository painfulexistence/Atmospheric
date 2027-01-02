in vec2 vTextureCoord;
in vec2 vPlace;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uPlace;

void main()
{
    vec4 color = texture(uTexture, vTextureCoord);
    float light = 1.0 - smoothstep(0.0, 0.25, abs(vPlace.x - vPlace.y * 0.3 - uPlace));
    finalColor = color + vec4(1.0, 0.9, 0.4, 0.0) * light * 0.6 * color.a;
}
