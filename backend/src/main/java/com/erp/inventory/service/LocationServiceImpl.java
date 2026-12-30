package com.erp.inventory.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.erp.inventory.entity.Location;
import com.erp.basedata.entity.Warehouse;
import com.erp.basedata.support.LocationCode;
import com.erp.config.BusinessException;
import com.erp.inventory.mapper.LocationMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;

@Service("inventoryLocationServiceImpl")
@RequiredArgsConstructor
public class LocationServiceImpl extends ServiceImpl<LocationMapper, Location> implements LocationService {

    private final WarehouseService warehouseService;

    @Override
    public boolean save(Location entity) {
        entity.setBinCode(LocationCode.valueOrGenerate(entity.getBinCode()));
        if (baseMapper.exists(new QueryWrapper<Location>().eq("bin_code", entity.getBinCode()))) {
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
    public List<Location> getByWarehouse(String warehouseCode) {
        return baseMapper.selectByWarehouse(warehouseCode);
    }

    @Override
    public Location getByCode(String warehouseCode, String locationCode) {
        // 先查 warehouse 拿 stock_id, 再按 stock_id + bin_code 查 location
        Warehouse wh = warehouseService.getByCode(warehouseCode);
        if (wh == null) return null;
        return getOne(new QueryWrapper<Location>()
                .eq("stock_id", wh.getStockId())
                .eq("bin_code", locationCode));
    }
}
