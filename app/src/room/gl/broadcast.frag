#version 300 es
precision highp float;

in vec2 v_texCoord;
in vec2 v_pos;

uniform sampler2D u_frameTexture;
uniform sampler2D u_avatarTexture;
uniform bool u_avatarActive;
uniform bool u_flip; // Whether to flip the frame texture horizontally
uniform float u_radius;
uniform vec2 u_size;
uniform vec2 u_frameSize;
uniform vec2 u_avatarSize;
uniform float u_opacity;
uniform float u_frameOpacity; // Pre-computed frame opacity (0-1)

out vec4 fragColor;

#include "./util/sdf.glsl"

// Centered object-fit: cover UV crop so video/avatars fill vertical 6:9 story or 1:1 square cards without stretching.
vec2 coverUV(vec2 uv, vec2 boxSize, vec2 mediaSize) {
	if (mediaSize.x <= 0.0 || mediaSize.y <= 0.0 || boxSize.x <= 0.0 || boxSize.y <= 0.0) {
		return uv;
	}
	float boxAspect = boxSize.x / boxSize.y;
	float mediaAspect = mediaSize.x / mediaSize.y;
	vec2 scale = vec2(1.0);
	if (mediaAspect > boxAspect) {
		scale.x = boxAspect / mediaAspect;
	} else {
		scale.y = mediaAspect / boxAspect;
	}
	return (uv - 0.5) * scale + 0.5;
}

void main() {
	// Calculate position from center
	vec2 center = (v_pos - 0.5) * u_size;

	// Calculate SDF for rounded corners
	float dist = roundedBoxSDF(center, u_size * 0.5, u_radius);

	// Discard pixels outside the rounded rectangle
	if (dist > 0.0) {
		discard;
	}

	// Smooth edge antialiasing
	float alpha = 1.0 - smoothstep(-1.0, 0.0, dist);

	// Calculate aspect-cover texture coordinates (flip horizontally if needed for frame)
	vec2 baseFrameUV = u_flip ? vec2(1.0 - v_texCoord.x, v_texCoord.y) : v_texCoord;
	vec2 frameTexCoord = coverUV(baseFrameUV, u_size, u_frameSize);
	vec2 avatarTexCoord = coverUV(v_texCoord, u_size, u_avatarSize);

	// Sample textures using pre-computed opacity values
	vec4 frameColor = u_frameOpacity > 0.0 ? texture(u_frameTexture, frameTexCoord) : vec4(0.0, 0.0, 0.0, 1.0);
	vec4 avatarColor = u_avatarActive && u_frameOpacity < 1.0 ? texture(u_avatarTexture, avatarTexCoord) : vec4(0.0, 0.0, 0.0, 1.0);
	vec4 baseColor = mix(avatarColor, frameColor, u_frameOpacity);

	fragColor = vec4(baseColor.rgb, baseColor.a * alpha * u_opacity);
}
