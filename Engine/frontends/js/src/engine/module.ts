/** The functions of bindings/*.cpp as JavaScript sees them. Pointers and ids are numbers. */
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export interface EngineRigidbody {
    mass: number;
    linearVelocity: Vec3;
    angularVelocity: Vec3;
    linearFactor: Vec3;
    angularFactor: Vec3;
    addForce(force: Vec3): void;
    addForceAtPosition(force: Vec3, position: Vec3): void;
    addImpulse(impulse: Vec3): void;
    addImpulseAtPosition(impulse: Vec3, position: Vec3): void;
    addTorque(torque: Vec3): void;
    addTorqueImpulse(impulse: Vec3): void;
    setGravity(acceleration: Vec3): void;
    wakeUp(): void;
    sleep(): void;
}

export interface EngineCamera {
    yaw(radians: number): void;
    pitch(radians: number): void;
    setPerspective(fov: number, aspect: number, near: number, far: number): void;
    setOrthographic(width: number, height: number, near: number, far: number): void;
    setEyeDirection(direction: Vec3): void;
    getEyePosition(): Vec3;
    getEyeDirection(): Vec3;
}

export interface EngineLight {
    intensity: number;
    ambient: Vec3;
    diffuse: Vec3;
    specular: Vec3;
    direction: Vec3;
    castShadow: boolean;
    shadowDistance: number;
}

export interface EngineObject {
    position: Vec3;
    rotation: Vec3;
    scale: Vec3;
    velocity: Vec3;
    isActive: boolean;
    setName(name: string): void;
    setPhysicsActivated(on: boolean): void;
    getWorldPosition(): Vec3;
    /** The address of nine floats: position, rotation and scale. */
    getPlace(): number;
    /** The address of the byte to note a change of them in. */
    getTransformState(): number;
    getAddress(): number;
    setParent(parent: EngineObject | null): void;
    addMesh(mesh: number, material: number): void;
    addLight(options: object): EngineLight;
    addCamera(options: object): EngineCamera;
    addRigidbody(options: object): EngineRigidbody;
    reportCollisions(): void;
}

export interface EngineAudio {
    loadSound(path: string): number;
    unloadSound(id: number): void;
    playSound(id: number, volume: number): void;
    playSoundVariation(id: number, volume: number, minPitch: number, maxPitch: number): void;
    stopSound(id: number): void;
    setSoundVolume(id: number, volume: number): void;
    isSoundPlaying(id: number): boolean;
    loadMusic(path: string): number;
    unloadMusic(id: number): void;
    playMusic(id: number, loop: boolean): void;
    stopMusic(id: number): void;
    smoothStopMusic(id: number, seconds: number): void;
    setMusicVolume(id: number, volume: number): void;
    isMusicPlaying(id: number): boolean;
    stopAllSounds(): void;
    stopAllMusic(): void;
    stopAll(): void;
}

export interface EngineInput {
    isKeyDown(key: unknown): boolean;
    isKeyUp(key: unknown): boolean;
    isKeyPressed(key: unknown): boolean;
    isKeyReleased(key: unknown): boolean;
    isMouseButtonDown(button: number): boolean;
    isMouseButtonPressed(button: number): boolean;
    getMousePosition(): Vec2;
}

export interface EngineModule {
    HEAPU8: Uint8Array;
    HEAPU32: Uint32Array;
    HEAPF32: Float32Array;
    _malloc(bytes: number): number;
    _free(pointer: number): void;

    createApplication(options: { width: number; height: number; antialias: boolean }): Promise<void> | void;
    destroyApplication(): void;
    /** Without drawing, what is on the canvas stays. */
    step(seconds: number, isDrawn: boolean): void;
    resize(width: number, height: number): void;
    isWebGPU(): boolean;
    writeFile(path: string, pointer: number, bytes: number): void;
    terminateAllThreads?(): void;

    createTexture(pixels: number, width: number, height: number, nearest: boolean): number;
    updateTexture(id: number, pixels: number, width: number, height: number): void;
    destroyTexture(id: number): void;
    createCanvasTexture(width: number, height: number, nearest: boolean, antialias: boolean): number;
    createFloatTexture(pixels: number, width: number, height: number): number;
    readTexture(id: number, x: number, y: number, width: number, height: number, out: number): void;
    reserveDisplayList(words: number): number;
    commitDisplayList(words: number): void;
    drawDisplayListNow(words: number): void;
    createShader(
        vertex: string,
        vertexEntry: string,
        fragment: string,
        fragmentEntry: string,
        slots: number[],
    ): number;
    describeShader(id: number): {
        slots: { kind: number; name: string; type: number; count: number }[];
        attributes: Record<string, number>;
    };
    destroyShader(id: number): void;
    createBuffer(forIndices: boolean): number;
    updateBuffer(id: number, data: number, bytes: number): void;
    destroyBuffer(id: number): void;
    /** See scene/nodes.ts and renderer/SceneLink.ts. */
    setSceneColumns(pointers: number[], capacity: number): void;
    setSceneChildren(lists: number, words: number): void;
    releaseSceneNode(node: number): void;
    sceneFrameChanged(frame: number): void;
    prepareScene(root: number, blend: number): number;
    setGeometry(
        id: number,
        positions: number,
        uvs: number,
        vertexCount: number,
        indices: number,
        indexCount: number,
    ): void;
    setGeometryParts(id: number, parts: number, count: number): void;
    destroyGeometry(id: number): void;
    setClearColor(r: number, g: number, b: number, a: number): void;

    setSceneEnabled(enabled: boolean): void;
    setSky(options: object): void;
    setPostProcess(options: object): void;
    createCubeMesh(size: number): number;
    createSphereMesh(radius: number, segments: number): number;
    createPlaneMesh(width: number, height: number): number;
    createCapsuleMesh(radius: number, height: number): number;
    loadGLTF(path: string): number;
    createMaterial(options: object): number;

    spawn(position: Vec3, rotation: Vec3, scale: Vec3): EngineObject;
    destroy(object: EngineObject): void;
    getTransformsChangedFlag(): number;
    takeCollisions(report: (object: number, other: number) => void): void;
    worldToScreen(point: Vec3): Vec3;
    screenToWorld(point: Vec3): Vec3;
    raycast(from: Vec3, to: Vec3): { point: Vec3; normal: Vec3; distance: number; address: number } | null;
    setGravity(acceleration: Vec3): void;

    getAudio(): EngineAudio;
    getInput(): EngineInput;
    Key: Record<string, unknown>;
}

/** Runs `use` with the bytes in the engine's memory. */
export function withBytes<T>(engine: EngineModule, data: ArrayBufferView, use: (pointer: number) => T): T {
    const pointer = engine._malloc(Math.max(1, data.byteLength));
    if (!pointer) throw new Error(`The engine is out of memory (${data.byteLength} bytes asked for)`);
    try {
        // Read HEAPU8 after the allocation: it may have moved the heap.
        engine.HEAPU8.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), pointer);
        return use(pointer);
    } finally {
        engine._free(pointer);
    }
}
