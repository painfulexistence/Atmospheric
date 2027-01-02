#include "Atmospheric/audio_subsystem.hpp"
#include "bindings.hpp"

static AudioSubsystem* GetAudio() {
    return AudioSubsystem::Get();
}

// The loaders take a C string, which embind does not pass.
static SoundID LoadSound(AudioSubsystem& audio, const std::string& url) {
    return audio.LoadSound(url.c_str());
}

static MusicID LoadMusic(AudioSubsystem& audio, const std::string& url) {
    return audio.LoadMusic(url.c_str());
}

EMSCRIPTEN_BINDINGS(atmospheric_audio) {
    emscripten::function("getAudio", &GetAudio, emscripten::allow_raw_pointers());

    emscripten::class_<AudioSubsystem>("AudioSubsystem")
        .function("loadSound", &LoadSound)
        .function("unloadSound", &AudioSubsystem::UnloadSound)
        .function("playSound", &AudioSubsystem::PlaySound)
        .function("playSoundVariation", &AudioSubsystem::PlaySoundVariation)
        .function("stopSound", &AudioSubsystem::StopSound)
        .function("setSoundVolume", &AudioSubsystem::SetSoundVolume)
        .function("isSoundPlaying", &AudioSubsystem::IsSoundPlaying)
        .function("loadMusic", &LoadMusic)
        .function("unloadMusic", &AudioSubsystem::UnloadMusic)
        .function("playMusic", &AudioSubsystem::PlayMusic)
        .function("stopMusic", &AudioSubsystem::StopMusic)
        .function("smoothStopMusic", &AudioSubsystem::SmoothStopMusic)
        .function("setMusicVolume", &AudioSubsystem::SetMusicVolume)
        .function("isMusicPlaying", &AudioSubsystem::IsMusicPlaying)
        .function("stopAllSounds", &AudioSubsystem::StopAllSounds)
        .function("stopAllMusic", &AudioSubsystem::StopAllMusics)
        .function("stopAll", &AudioSubsystem::StopAll);
}
