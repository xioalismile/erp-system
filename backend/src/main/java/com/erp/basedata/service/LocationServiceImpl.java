package com.erp.basedata.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.erp.basedata.entity.Location;
import com.erp.basedata.mapper.LocationMapper;
import com.erp.basedata.support.LocationCode;
import com.erp.config.BusinessException;
import org.springframework.stereotype.Service;

@Service
public class LocationServiceImpl extends ServiceImpl<LocationMapper, Location> implements LocationService {

    @Override
    public boolean save(Location entity) {
        LocationCode.assignIfMissing(entity);
        if (existsByCode(entity.getBinCode())) {
            throw new BusinessException("货位编码已存在");
        }
        return super.save(entity);
    }

    @Override
    public boolean updateById(Location entity) {
        if (entity.getBinCode() != null && entity.getBinCode().isBlank()) {
            throw new BusinessException("已有货位编码不能清空");
        }
        return super.updateById(entity);
    }

    @Override
    public Location getByCode(String binCode) {
        return getOne(new QueryWrapper<Location>().eq("bin_code", binCode));
    }

    @Override
    public boolean existsByCode(String binCode) {
        return baseMapper.exists(new QueryWrapper<Location>().eq("bin_code", binCode));
    }

    @Override
    public boolean existsByCodeExcludeId(String binCode, Long binId) {
        return baseMapper.exists(new QueryWrapper<Location>()
                .eq("bin_code", binCode).ne("bin_id", binId));
    }
}
