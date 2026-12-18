#include <whisper.h>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace {
constexpr int deviceRate = 24000;
constexpr int maxRecordingSeconds = 120;
constexpr int minVoicedBlocks = 8;
constexpr float minEarlyTokenProbability = 0.25f;
constexpr float minRms = 0.003f;
constexpr float peakHeadroom = 4.0f;
constexpr int leadInMs = 500;
constexpr int clipLimit = 32500;
constexpr int maxClippedPercent = 1;

std::string prepareAudio(std::vector<int16_t>& pcm, int rate, int& offsetMs) {
    const int blockSize = rate / 100;
    int voiced = 0;
    int clipped = 0;
    float peak = 0, quietest = 1, voicedSum = 0;
    for (int start = 0; start + blockSize <= int(pcm.size()); start += blockSize) {
        double sum = 0, squares = 0;
        for (int i = start; i < start + blockSize; ++i) {
            if (std::abs(pcm[i]) >= clipLimit) ++clipped;
            const double value = pcm[i] / 32768.0;
            sum += value;
            squares += value * value;
        }
        const double mean = sum / blockSize;
        const float rms = std::sqrt(std::max(0.0, squares / blockSize - mean * mean));
        peak = std::max(peak, rms);
        quietest = std::min(quietest, rms);
        if (rms > minRms) {
            // Skip empty opening windows but leave room for soft initial consonants.
            if (!voiced) offsetMs = std::max(0, start / (rate / 1000) - leadInMs);
            voicedSum += rms;
            ++voiced;
        }
    }
    if (100 * clipped >= int(pcm.size()) * maxClippedPercent) return "clipped";
    if (voiced < minVoicedBlocks || peak < 2 * quietest) return "quiet";
    // Keep a loud button click from masking quiet words.
    const float limit = peakHeadroom * voicedSum / voiced;
    if (peak > limit) {
        const float knee = 32768.0f * limit / 2;
        for (auto& sample : pcm) {
            const float magnitude = std::abs(sample);
            if (magnitude <= knee) continue;
            const float reduced = knee * (1 + std::tanh(magnitude / knee - 1));
            sample = std::lround(std::copysign(reduced, sample));
        }
    }
    return "";
}

std::vector<float> convert(const std::vector<int16_t>& pcm, int rate) {
    std::vector<float> audio(pcm.size() * WHISPER_SAMPLE_RATE / rate);
    if (rate == WHISPER_SAMPLE_RATE) {
        std::transform(pcm.begin(), pcm.end(), audio.begin(), [](int16_t s) { return s / 32768.f; });
        return audio;
    }

    // At 24 kHz the output positions alternate between whole and half samples.
    // A Hann-windowed sinc rejects frequencies above the new Nyquist limit.
    constexpr int radius = 24;
    constexpr double cutoffHz = 7000;
    constexpr double bandwidth = 2 * cutoffHz / deviceRate;
    float kernel[2][2 * radius + 1];
    for (int phase = 0; phase < 2; ++phase) {
        for (int tap = -radius; tap <= radius; ++tap) {
            const double x = tap - phase * 0.5;
            const double window = 0.5 + 0.5 * std::cos(M_PI * x / radius);
            const double sinc = x == 0 ? bandwidth : std::sin(M_PI * bandwidth * x) / (M_PI * x);
            kernel[phase][tap + radius] = window * sinc / 32768.0;
        }
    }
    for (int i = 0; i < int(audio.size()); ++i) {
        const int center = 3 * i / 2;
        const int begin = std::max(0, center - radius);
        const int end = std::min(int(pcm.size()), center + radius + 1);
        for (int j = begin; j < end; ++j) {
            audio[i] += kernel[i % 2][j - center + radius] * pcm[j];
        }
    }
    return audio;
}

std::string decode(whisper_context* context, const std::vector<float>& audio, bool final, int offsetMs) {
    auto params = whisper_full_default_params(final ? WHISPER_SAMPLING_BEAM_SEARCH : WHISPER_SAMPLING_GREEDY);
    params.language = "en";
    params.offset_ms = offsetMs;
    params.no_context = true;
    params.print_progress = params.print_realtime = params.print_timestamps = false;
    params.temperature_inc = 0;
    params.suppress_nst = true;
    params.single_segment = !final;
    if (whisper_full(context, params, audio.data(), int(audio.size())) != 0) return "error";

    const bool shortPreview = !final && audio.size() < WHISPER_SAMPLE_RATE;
    bool tentative = false;
    std::string text;
    for (int i = 0; i < whisper_full_n_segments(context); ++i) {
        if (whisper_full_get_segment_no_speech_prob(context, i) > params.no_speech_thold) return "uncertain";
        int textTokens = 0;
        float logProbability = 0;
        for (int j = 0; j < whisper_full_n_tokens(context, i); ++j) {
            const auto token = whisper_full_get_token_data(context, i, j);
            if (token.id >= whisper_token_eot(context)) continue;
            if (shortPreview) {
                // A confident punctuation token can follow a guess at an unfinished word.
                std::string_view piece = whisper_full_get_token_text(context, i, j);
                if (std::any_of(piece.begin(), piece.end(), [](unsigned char c) { return std::isalnum(c); })) {
                    tentative = token.p < minEarlyTokenProbability;
                }
            }
            logProbability += token.plog;
            ++textTokens;
        }
        if (!textTokens || !(logProbability / textTokens >= params.logprob_thold)) return "uncertain";
        text += whisper_full_get_segment_text(context, i);
    }
    if (text.empty() || tentative) return "uncertain";
    for (auto& c : text) if (static_cast<unsigned char>(c) < 32) c = ' ';
    return "text " + text;
}
}

int main(int argc, char** argv) {
    if (argc != 2) return 1;
    whisper_log_set([](ggml_log_level, const char*, void*) {}, nullptr);
    auto* context = whisper_init_from_file_with_params(argv[1], whisper_context_default_params());
    if (!context) return 1;
    std::cout << "ready " << maxRecordingSeconds << std::endl;
    uint32_t header[3];
    while (std::cin.read(reinterpret_cast<char*>(header), sizeof(header))) {
        const auto [rate, count, final] = header;
        if ((rate != deviceRate && rate != WHISPER_SAMPLE_RATE) || count == 0 ||
            count > rate * maxRecordingSeconds || final > 1) return 1;
        std::vector<int16_t> pcm(count);
        if (!std::cin.read(reinterpret_cast<char*>(pcm.data()), count * sizeof(int16_t))) return 1;
        int offsetMs = 0;
        auto response = prepareAudio(pcm, rate, offsetMs);
        if (response.empty()) {
            auto audio = convert(pcm, rate);
            response = decode(context, audio, final, offsetMs);
            std::fill(audio.begin(), audio.end(), 0);
        }
        std::fill(pcm.begin(), pcm.end(), 0);
        std::cout << response << std::endl;
    }
    whisper_free(context);
    return std::cin.gcount() != 0;
}
