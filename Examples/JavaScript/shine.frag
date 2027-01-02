in vec2 vTextureCoord;
in vec2 vPlace;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uBackTexture; // what is behind the panel, the 3D world included
uniform highp vec4 uInputSize;
uniform float uPlace;

void main()
{
    vec4 color = texture(uTexture, vTextureCoord);
    vec4 behind = vec4(0.0);
    for (float x = -7.5; x <= 7.5; x += 2.5) {
        for (float y = -7.5; y <= 7.5; y += 2.5)
            behind += texture(uBackTexture, vTextureCoord + vec2(x, y) * uInputSize.zw) / 49.0;
    }
    // The panel lets a quarter through: here that is the blurred world, as through frosted glass.
    float shape = min(1.0, color.a / 0.75);
    color += vec4(behind.rgb, 1.0) * (shape - color.a);
    float light = 1.0 - smoothstep(0.0, 0.25, abs(vPlace.x - vPlace.y * 0.3 - uPlace));
    finalColor = color + vec4(1.0, 0.9, 0.4, 0.0) * light * 0.6 * color.a;
}
