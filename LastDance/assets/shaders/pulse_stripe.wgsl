// LastDance 自定义 Surface Shader Hook 示例：脉冲条纹 + 径向呼吸缩放

fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    var surf = default_vertex(in);
    let wave = sin(uScene.sceneTime * 4.0 + in.position.y * 6.0) * 0.04;
    surf.localPos.x *= 1.0 + wave * 2.0;
    surf.localPos.z *= 1.0 + wave * 2.0;
    return surf;
}

fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    var surf = default_fragment(in, mat);
    let uv = engine_transformUV(in.uv, mat);
    let band = smoothstep(0.55, 0.95, sin(uv.y * 18.0 - uScene.sceneTime * 5.0));
    surf.emissive = mat.custom0.rgb * band * 2.2;
    return surf;
}
